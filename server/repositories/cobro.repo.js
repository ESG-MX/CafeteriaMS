// REPOSITORIO de cobro (comedor) — única capa que habla SQL.
const db = require('../db')
const { TZ_DEFAULT } = require('../lib/dates')
const { momentoCobro } = require('../lib/sqlDates')

/* El límite cuenta por el día en que se COBRÓ. Un cobro encolado se inserta al
   sincronizar: contarlo por `created_at` lo pondría en el día siguiente y le
   dejaría el límite intacto a quien ya comió. */
const MOMENTO = momentoCobro('purchases')

// ── Empleado, siempre acotado a la empresa del scanner ──
const findByNumber = (number, clientId) =>
  db.getAsync('SELECT * FROM employees WHERE employee_number=? AND client_id=? AND active=1',
              [number, clientId])

// El id llega ya resuelto por comparación de huella en el navegador
const findById = (id, clientId) =>
  db.getAsync('SELECT * FROM employees WHERE id=? AND client_id=? AND active=1', [id, clientId])

/* Cobro FACIAL: el lector identifica la cara y emite SU consecutivo; aquí se
   traduce al empleado. 🚨 Solo por `external_employee_id` — nunca cayendo al número
   de empleado. Son dos numeraciones distintas que pueden coincidir: el 5 del
   lector puede ser el número de empleado de otra persona, y el respaldo no
   fallaría, le cobraría a ella. Ver CLAUDE.md → Reconocimiento facial. */
const findByFacialId = (facialId, clientId) =>
  db.getAsync(
    'SELECT * FROM employees WHERE external_employee_id=? AND client_id=? AND active=1',
    [facialId, clientId])

// ── Configuración de la unidad ──
const scanMethod = (clientId, method) =>
  db.getAsync('SELECT enabled FROM client_scan_methods WHERE client_id=? AND method=?',
              [clientId, method])

// `operating_day_start` va aquí porque se pide junto con la zona: los dos definen "qué día es".
const timezoneOf = (clientId) =>
  db.getAsync('SELECT timezone_offset, operating_day_start FROM clients WHERE id=?', [clientId])

const clientName = (clientId) =>
  db.getAsync('SELECT name FROM clients WHERE id=?', [clientId])

// ── Servicio ──
// Qué servicio está corriendo a esta hora, según el horario de la unidad
/* TODOS los servicios de esa franja, no el primero que devuelva la base.
   🚨 En Demo Company A conviven dos poblaciones a la misma hora (Personal y Sores),
   así que a las 09:30 coinciden varios. Antes esto era getAsync SIN ORDER BY:
   la elección quedaba al plan de ejecución y a un empleado de Sores le tocaba
   "Desayuno Personal" —que tiene bloqueado— con un "servicio no autorizado".
   Trae de una vez el acceso del empleado para poder elegir sin más viajes. */
const serviceBySchedule = (clientId, dayOfWeek, timeStr, employeeId = null) =>
  db.allAsync(`
    SELECT DISTINCT cs.service_type_id, cs.requires_access, esa.enabled
      FROM client_services cs
      JOIN service_types st ON cs.service_type_id = st.id
      JOIN schedules sch ON sch.service_type_id = cs.service_type_id
      LEFT JOIN employee_service_access esa
             ON esa.service_type_id = cs.service_type_id AND esa.employee_id = ?
     WHERE cs.client_id=? AND cs.active=1 AND st.active=1
       AND sch.active=1 AND sch.day_of_week=?
       AND sch.start_time <= ? AND sch.end_time >= ?`,
    [employeeId, clientId, dayOfWeek, timeStr, timeStr])

const getService = (serviceId) =>
  db.getAsync('SELECT * FROM service_types WHERE id=? AND active=1', [serviceId])

const contractedService = (clientId, serviceId) =>
  db.getAsync('SELECT * FROM client_services WHERE client_id=? AND service_type_id=? AND active=1',
              [clientId, serviceId])

// ── Reglas de consumo ──
/* Anti-duplicado: un cobro igual dentro de 60 segundos.
   🚨 Se compara contra el MOMENTO del cobro, no contra la hora de inserción. La cola
   sube todo en una ráfaga: comparando la inserción, el segundo cobro de una
   persona se rechazaba como duplicado aunque se hubiera capturado 90 s después
   (reproducido el 24-sep-2026, cobros 311 y face:1091). Y en línea, alguien que
   cobra justo después de que subió su cobro de hace horas no es un duplicado.
   - `momento` (cobro diferido): ventana de ±60 s alrededor de la captura.
   - Sin `momento` (en línea): los últimos 60 s, como siempre. */
const recentPurchase = (employeeId, serviceId, momento = null) => momento
  ? db.getAsync(`
      SELECT id FROM purchases
      WHERE employee_id=? AND service_type_id=? AND status='approved'
        AND ${MOMENTO} > DATEADD(SECOND, -60, ?)
        AND ${MOMENTO} < DATEADD(SECOND,  60, ?)`,
      [employeeId, serviceId, momento, momento])
  : db.getAsync(`
      SELECT id FROM purchases
      WHERE employee_id=? AND service_type_id=? AND status='approved'
        AND ${MOMENTO} >= DATEADD(SECOND, -60, GETDATE())`,
      [employeeId, serviceId])

const serviceAccess = (employeeId, serviceId) =>
  db.getAsync('SELECT * FROM employee_service_access WHERE employee_id=? AND service_type_id=?',
              [employeeId, serviceId])

// Cobros desde una fecha. `exact` distingue el día del acumulado semanal.
// ⚠️ created_at se corre por el offset: `since` ya viene en hora de la unidad y
// comparar contra el día UTC mezcla dos calendarios (ver CLAUDE.md).
const countPurchases = (employeeId, serviceId, since, exact, tzOffset) =>
  db.getAsync(`
    SELECT COUNT(*) as cnt FROM purchases
    WHERE employee_id=? AND service_type_id=? AND status='approved'
      AND CAST(DATEADD(HOUR, ?, ${MOMENTO}) AS DATE) ${exact ? '=' : '>='} CAST(? AS DATE)`,
    [employeeId, serviceId, tzOffset ?? TZ_DEFAULT, since])

/* ── GRUPO DE CONSUMO ────────────────────────────────────────────────────
   Servicios de la unidad que cuentan como UNO para el límite diario (la cena de
   Demo Company D, partida en dos porque un horario no puede cruzar la medianoche).
   🚨 Se cuenta por DÍA OPERATIVO: el día local corrido `corte` horas hacia atrás,
   así una cena a las 00:30 cuenta como del día anterior. El offset se le resta
   al de la zona en la MISMA expresión que `countPurchases` usa para el día. */
const groupServiceIds = (clientId, group) =>
  db.allAsync(
    'SELECT service_type_id FROM client_services WHERE client_id=? AND active=1 AND consumption_group=?',
    [clientId, group])

const countGroup = (employeeId, serviceIds, diaOperativo, tzOffset, corte) =>
  db.getAsync(`
    SELECT COUNT(*) as cnt FROM purchases
    WHERE employee_id=? AND status='approved'
      AND service_type_id IN (${serviceIds.map(() => '?').join(',')})
      AND CAST(DATEADD(HOUR, ?, ${MOMENTO}) AS DATE) = CAST(? AS DATE)`,
    [employeeId, ...serviceIds, (tzOffset ?? TZ_DEFAULT) - (corte || 0), diaOperativo])

/* El cobro que YA se registró con esa clave. Si existe, el reintento devuelve
   ESTE en vez de crear otro — y sin volver a evaluar ninguna regla: el cobro
   ya ocurrió, revisarlo de nuevo solo puede dar un resultado distinto. */
const findByRequestId = (clientId, requestId) =>
  db.getAsync(`
    SELECT id, employee_name, employee_number, client_id, service_name, price,
           over_limit, created_at
      FROM purchases
     WHERE client_id=? AND client_request_id=?`,
    [clientId, requestId])

/* ── COPIA LOCAL DEL KIOSCO ──────────────────────────────────────────────
   Lo que la terminal necesita para decidir un cobro sin red. Son cuatro
   consultas y se piden juntas: la copia se arma entera o no se arma.
   ⚠️ Solo lectura. El kiosco la lee, nunca la escribe. */
const empleadosActivos = (clientId) =>
  db.allAsync(
    /* `external_employee_id` va para que el kiosco pueda traducir el id del
       lector SIN RED. El servicio lo omite del JSON cuando es NULL: casi nadie
       tiene correspondencia y repetir `facial:null` 195 veces engorda la copia
       sin decir nada. */
    `SELECT id, employee_number, name, external_employee_id FROM employees
      WHERE client_id=? AND active=1 ORDER BY employee_number`, [clientId])

const serviciosContratados = (clientId) =>
  db.allAsync(`
    SELECT cs.service_type_id, cs.requires_access, st.name, st.price
      FROM client_services cs
      JOIN service_types st ON cs.service_type_id = st.id
     WHERE cs.client_id=? AND cs.active=1 AND st.active=1`, [clientId])

const horariosDe = (clientId) =>
  db.allAsync(`
    SELECT DISTINCT sch.service_type_id, sch.day_of_week, sch.start_time, sch.end_time
      FROM schedules sch
      JOIN client_services cs ON cs.service_type_id = sch.service_type_id
     WHERE cs.client_id=? AND cs.active=1 AND sch.active=1`, [clientId])

/* El aparato de cobro de la unidad — a quién le habla el puente del kiosco.
   🚨 Trae la CLAVE, así que quien lo llame decide si sale del servidor: el
   servicio tiene dos caminos, uno que la incluye y otro que no. Ver
   `dispositivoDe` / `dispositivoParaCopia` en cobro.service.js.
   ⚠️ Devuelve UNA fila. La unicidad la hace cumplir `UQ_client_devices_activo`,
   no este `TOP 1`: sin el índice, dos filas activas dejarían la elección al
   plan de ejecución — el defecto de Sores por otra puerta. */
const dispositivoDe = (clientId) =>
  db.getAsync(`
    SELECT TOP 1 id, tipo, ip, puerto, usuario, clave, minors
      FROM client_devices
     WHERE client_id=? AND active=1
     ORDER BY id`, [clientId])

/* Alta o edición del aparato de la unidad. Un MERGE y no "leer + decidir":
   con dos pestañas abiertas, la segunda lectura vería un estado viejo.
   🚨 `COALESCE(s.clave, t.clave)` es la regla de "vacío NO borra" escrita en
   SQL: el formulario manda la clave en NULL cuando nadie la retecleó, y así la
   guardada sobrevive. Sin esto, editar la IP dejaría al kiosco sin poder
   autenticarse y nadie ataría una cosa con la otra.
   ⚠️ Solo casa con filas ACTIVAS: una dada de baja es historial y no se pisa —
   se inserta una nueva, que es lo que permite el índice filtrado. */
const guardarDispositivo = (clientId, d) =>
  db.runAsync(`
    MERGE INTO client_devices AS t
    USING (SELECT ? AS client_id, ? AS tipo, ? AS ip, ? AS puerto,
                  ? AS usuario, ? AS clave, ? AS minors) AS s
      ON t.client_id = s.client_id AND t.tipo = s.tipo AND t.active = 1
    WHEN MATCHED THEN UPDATE SET
      ip = s.ip, puerto = s.puerto, usuario = s.usuario,
      clave = COALESCE(s.clave, t.clave), minors = s.minors
    WHEN NOT MATCHED THEN
      INSERT (client_id, tipo, ip, puerto, usuario, clave, minors, active)
      VALUES (s.client_id, s.tipo, s.ip, s.puerto, s.usuario, s.clave, s.minors, 1);`,
    [clientId, d.tipo, d.ip, d.puerto, d.usuario, d.clave ?? null, d.minors])

/* Baja: `active = 0`, nunca DELETE. La fila es el historial de a qué aparato
   apuntó esta unidad, y el índice filtrado deja convivir las dadas de baja. */
const bajaDispositivo = (clientId, id) =>
  db.runAsync(`UPDATE client_devices SET active = 0
                WHERE id = ? AND client_id = ? AND active = 1`, [id, clientId])

/* La configuración de la PANTALLA de cobro: qué métodos ofrece la terminal y
   cómo imprime. Sin esto en la copia, un arranque sin red deja el Scanner sin
   ningún método y con el aviso "no hay métodos de cobro habilitados", que
   manda a revisar la configuración de la empresa estando perfecta. */
const metodosDe = (clientId) =>
  db.allAsync('SELECT method, enabled FROM client_scan_methods WHERE client_id=?', [clientId])

/* Además de cómo imprime, trae lo que decide QUÉ lleva el ticket: tipo de unidad, formato de
   comanda y censo (la copia los entrega crudos; la regla vive en el cliente). */
const impresionDe = (clientId) =>
  db.getAsync('SELECT silent_print, print_ticket, type, comanda_mode, uses_census FROM clients WHERE id=?', [clientId])

// Solo las filas de esta empresa: el acceso es por empleado y no se comparte.
const accesosDe = (clientId) =>
  db.allAsync(`
    SELECT esa.employee_id, esa.service_type_id, esa.enabled
      FROM employee_service_access esa
      JOIN employees e ON e.id = esa.employee_id
     WHERE e.client_id=? AND e.active=1`, [clientId])

// ── Registro ──
/* ⚠️ `rfid_code` (nombre legacy del RFID retirado) se sigue nombrando en el
   INSERT pero el servicio lo manda en NULL desde sep-2026. Se deja `?? null`
   y no un NULL fijo aquí: si alguien vuelve a poblarlo desde el servicio, se
   escribe — un NULL cableado en el repositorio lo tiraría en silencio, que es
   la clase de descarte que este repo evita. */
const insertPurchase = (p) =>
  db.runAsync(`
    INSERT INTO purchases
      (rfid_code, employee_id, employee_name, employee_number, client_id, client_name, service_type_id, service_name, price, status, client_request_id, over_limit, captured_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`,
    [p.rfid_code ?? null, p.employee_id, p.employee_name, p.employee_number,
     p.client_id, p.client_name, p.service_type_id, p.service_name, p.price,
     p.client_request_id ?? null, p.over_limit ? 1 : 0, p.captured_at ?? null])

module.exports = {
  findByNumber, findById, findByFacialId, scanMethod, timezoneOf, clientName,
  serviceBySchedule, getService, contractedService,
  recentPurchase, serviceAccess, countPurchases, groupServiceIds, countGroup,
  findByRequestId, insertPurchase,
  empleadosActivos, serviciosContratados, horariosDe, accesosDe, metodosDe, impresionDe,
  dispositivoDe, guardarDispositivo, bajaDispositivo,
}
