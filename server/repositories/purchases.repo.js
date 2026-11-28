// REPOSITORIO de compras (comedor) — única capa que habla SQL.
const db = require('../db')
const { diaLocal, horaLocal, momentoCobro } = require('../lib/sqlDates')
const { CONCEPTO_FORANEOS } = require('../lib/vales')
const { idsDeFiltro } = require('../lib/filtros')

/* ⚠️ Se agrupa por CUÁNDO SE COBRÓ, no por cuándo se insertó la fila. Un cobro
   que estuvo encolado se escribe al sincronizar; con `created_at` caería en
   otro día —y en un cierre de mes, en otro MES— que es justo el documento que
   se factura. */
const MOMENTO = momentoCobro('p')
const FECHA_LOCAL = diaLocal(MOMENTO)

// Rango inclusivo. Exige `clients c` unido para resolver el offset.
function rango({ clientId, from, to }) {
  let sql = ''
  const params = []
  if (clientId) { sql += ' AND p.client_id=?';        params.push(clientId) }
  if (from)     { sql += ` AND ${FECHA_LOCAL} >= ?`;  params.push(from) }
  if (to)       { sql += ` AND ${FECHA_LOCAL} <= ?`;  params.push(to) }
  return { sql, params }
}

// Historial (tope 1000 filas).
// ⚠️ El nombre vivo va con alias propio: `p.*` ya trae client_name y el driver
// concatenaría ambos ("Demo Company ADemo Company A"). El fallback se resuelve en el servicio.
function history(filtros) {
  let q = `SELECT TOP 1000 p.*, c.name AS current_client_name
             FROM purchases p LEFT JOIN clients c ON p.client_id = c.id
            WHERE 1=1`
  const { sql, params } = rango(filtros)
  q += sql
  /* `service_type_id` acepta UNA lista (`25,26`): un servicio partido en dos por cruzar la
     medianoche (la cena de Demo Company D) se filtra como uno solo. 🚨 Un valor inválido devuelve
     cero filas; ignorarlo mostraría todo a quien pidió algo concreto. */
  const ids = idsDeFiltro(filtros.service_type_id)
  if (ids && !ids.length) q += ' AND 1=0'
  else if (ids) { q += ` AND p.service_type_id IN (${ids.map(() => '?').join(',')})`; params.push(...ids) }
  if (filtros.employee_id)     { q += ' AND p.employee_id=?';     params.push(filtros.employee_id) }
  q += ' ORDER BY p.created_at DESC'
  return db.allAsync(q, params)
}

// Una fila por cobro aprobado (reporte Desglosado).
// `local_created_at`: la hora que se imprime, ya corrida a la zona de la unidad.
function detailRows(filtros) {
  let q = `SELECT p.id, p.created_at, p.employee_number, p.employee_name,
                  p.service_name, p.price, p.status, p.over_limit,
                  ${horaLocal(MOMENTO)} AS local_created_at,
                  COALESCE(p.client_name, c.name) as client_name
             FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
            WHERE p.status='approved'`
  const { sql, params } = rango(filtros)
  q += sql + ' ORDER BY p.created_at'
  return db.allAsync(q, params)
}

// Agrupado por empleado y servicio (reporte Cierre de Mes)
/* ⚠️ Agrupa también por `over_limit`: un consumo excedente no puede sumarse en
   el mismo renglón que uno normal, o quedaría facturado sin que se vea. Con
   cero excedentes —el caso de hoy— el documento sale idéntico. */
function payrollRows(filtros) {
  let q = `SELECT p.employee_number, p.employee_name, p.service_name, p.over_limit,
                  COUNT(*) as cantidad, SUM(p.price) as total,
                  COALESCE(p.client_name, c.name) as client_name
             FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
            WHERE p.status='approved'`
  const { sql, params } = rango(filtros)
  q += sql + ` GROUP BY p.employee_number, p.employee_name, p.service_name, p.over_limit,
                        p.client_id, p.client_name, c.name
               ORDER BY c.name, p.employee_name, p.service_name`
  return db.allAsync(q, params)
}

// ── Consumo (solo lectura) ──
/* Cruce día × servicio. Es la ÚNICA fuente de las tres vistas de Consumo: el
   total por día y el total por servicio se derivan de aquí, así que no pueden
   discrepar entre sí. Antes eran dos GROUP BY separados. */
function consumoByDayService(filtros) {
  const { sql, params } = rango(filtros)
  return db.allAsync(
    `SELECT ${FECHA_LOCAL} AS dia, p.service_name, COUNT(*) AS cantidad, SUM(p.price) AS total
       FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
      WHERE p.status='approved'${sql}
      GROUP BY ${FECHA_LOCAL}, p.service_name
      ORDER BY dia DESC, p.service_name`, params)
}

/* ── DETALLE POR COLABORADOR ──────────────────────────────────────────────
   Quién consumió qué, agrupado por empleado × servicio × precio. El precio va
   en el GROUP BY a propósito: si cambió a media semana, salen dos renglones en
   vez de un promedio que no existió nunca.
   Comparte el WHERE con el conteo para que la página y el total no puedan
   discrepar — mismo patrón que historyWhere() en comandas. */
const DETALLE_PAGE = 10

function detalleWhere(filtros) {
  const { sql, params } = rango(filtros)
  let where = `WHERE p.status='approved'${sql}`
  if (filtros.service) { where += ' AND p.service_name=?'; params.push(filtros.service) }
  /* Buscador sin acentos ni mayúsculas: el nombre se teclea. Misma colación que
     el padrón del censo — la de Azure es CI_AS y "gomez" no hallaría "Gómez". */
  if (filtros.q) {
    where += ` AND (p.employee_name COLLATE Latin1_General_CI_AI LIKE ?
                 OR p.employee_number LIKE ?)`
    params.push(`%${filtros.q}%`, `%${filtros.q}%`)
  }
  return { where, params }
}

function detalleRows(filtros, offset = 0) {
  const { where, params } = detalleWhere(filtros)
  return db.allAsync(`
    SELECT p.employee_number, p.employee_name, p.service_name, p.price,
           COUNT(*) AS cantidad, SUM(p.price) AS subtotal
      FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
      ${where}
     GROUP BY p.employee_number, p.employee_name, p.service_name, p.price
     ORDER BY p.employee_number, p.service_name
    OFFSET ${Math.max(0, Math.trunc(offset))} ROWS
     FETCH NEXT ${DETALLE_PAGE} ROWS ONLY`, params)
}

function detalleCount(filtros) {
  const { where, params } = detalleWhere(filtros)
  return db.getAsync(`
    SELECT COUNT(*) AS total FROM (
      SELECT 1 AS x FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
      ${where}
      GROUP BY p.employee_number, p.employee_name, p.service_name, p.price
    ) t`, params)
}

/* ── VALES DE FORÁNEOS ────────────────────────────────────────────────────
   Se cobran por COMEDOR, así que entran al Desglosado y al Cierre de Mes aunque no vivan en
   `purchases`: son comandas por cantidad (`bulk_concept = 'Foráneos'`) con su cargo en
   `comanda_services`. Una fila por CARGO. Es el contrapeso de `sinForaneos` en comandas.repo:
   lo que un lado excluye, este lo incluye.
   · Se filtra por la fecha del SERVICIO del vale (`service_date`, un DATE ya en el calendario de
     la unidad), no por la hora de captura: es la misma que usa Facturación y no cruza zonas.
   · LEFT JOIN al cargo: un vale cuyo servicio no existía queda como «Sin servicio asignar» con
     $0, para que el faltante se vea en vez de desaparecer del reporte. */
function foraneosRows({ clientId, from, to }) {
  let q = `SELECT c.id AS comanda_id, c.created_at, c.service_date, c.meal, c.bulk_qty,
                  ${horaLocal('c.created_at', 'cl')} AS local_created_at,
                  COALESCE(c.client_name, cl.name) AS client_name,
                  v.folio AS vale_folio,
                  cs.service_name, cs.service_price, COALESCE(cs.qty, c.bulk_qty, 1) AS qty
             FROM comandas c
             LEFT JOIN clients cl ON cl.id = c.client_id
             LEFT JOIN vales v ON v.id = c.vale_id
             LEFT JOIN comanda_services cs ON cs.comanda_id = c.id
            WHERE c.bulk_concept = ?`
  const params = [CONCEPTO_FORANEOS]
  if (clientId) { q += ' AND c.client_id=?';                       params.push(clientId) }
  if (from)     { q += ' AND c.service_date >= CAST(? AS DATE)';   params.push(from) }
  if (to)       { q += ' AND c.service_date <= CAST(? AS DATE)';   params.push(to) }
  q += ' ORDER BY c.service_date, c.id'
  return db.allAsync(q, params)
}

/* ── ASISTENCIA: cobros aprobados por EMPLEADO y por DÍA ───────────────────
   Una fila por (empleado, día con cobros) y, para quien no comió nunca en el
   periodo, UNA con `dia` NULL y `cobros` 0: el servicio la arma en matriz
   (empleado × día).
   · Parte de `employees`, no de `purchases`: quien nunca comió tiene que salir.
   · El periodo va en el JOIN, NO en el WHERE: un WHERE sobre `p` descartaría a
     los que no tienen cobros, que es justo lo que este reporte busca.
   · Solo el padrón ACTIVO. (Antes se sumaba quien comió y hoy está de baja; el
     formato nuevo lista a los activos.)
   · El día es el LOCAL de la unidad y sale del MOMENTO del cobro
     (`COALESCE(captured_at, created_at)`), igual que Consumo y el Desglosado.
   · "Cobro" = aprobado: un rechazo no se guarda en `purchases`.
   · La poda por `created_at` solo ayuda al índice y es SEGURA: `captured_at`
     nunca es posterior a `created_at`, así que nada anterior a (desde − 1 día)
     por inserción puede caer en el periodo.
   Los parámetros van en el orden en que aparecen en el texto SQL. */
function asistenciaPorDia({ clientId, from, to }) {
  return db.allAsync(
    `SELECT e.id, e.employee_number, e.name, e.department,
            ${FECHA_LOCAL} AS dia, COUNT(p.id) AS cobros
       FROM employees e
       JOIN clients c ON c.id = e.client_id
       LEFT JOIN purchases p ON p.employee_id = e.id AND p.status='approved'
            AND p.created_at >= DATEADD(DAY, -1, CAST(? AS DATE))
            AND ${FECHA_LOCAL} >= ? AND ${FECHA_LOCAL} <= ?
      WHERE e.client_id = ? AND e.active = 1
      GROUP BY e.id, e.employee_number, e.name, e.department, ${FECHA_LOCAL}
      ORDER BY TRY_CAST(e.employee_number AS BIGINT), e.employee_number, e.id`,
    [from, from, to, clientId])
}

const getClientName = (clientId) =>
  db.getAsync('SELECT name FROM clients WHERE id=?', [clientId])

module.exports = {
  history, detailRows, payrollRows, foraneosRows, consumoByDayService, getClientName,
  asistenciaPorDia,
  detalleRows, detalleCount, DETALLE_PAGE,
  // se exportan para pruebas: el filtro por día local es lo que se factura
  rango, FECHA_LOCAL,
}
