// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de comandas — ÚNICA capa que habla SQL para este dominio.
// No conoce req/res ni reglas de negocio; solo lee/escribe en la BD.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')
const { CONCEPTO_FORANEOS } = require('../lib/vales')

/* Los reportes de HOSPITAL (Cierre de Comandas, Detallado y Facturación) no llevan los vales de
   foráneos: esos se cobran por comedor (Desglosado y Cierre de Mes, ver purchases.repo). Las
   colaciones y los servicios por cantidad de Hermanos/Residentes SÍ se quedan aquí. `col` es la
   columna calificada con el alias de la consulta. */
const sinForaneos = (col) => ` AND (${col} IS NULL OR ${col} <> ?)`

// Empresa (para validar tipo/modo/zona horaria al crear una comanda)
/* ⚠️ Lista de columnas EXPLÍCITA: una configuración nueva que el servicio lea
   y que no esté aquí llega como `undefined` y la regla se apaga sin avisar.
   Pasó con `charge_colacion_service`: el cargo de la colación nunca se asignaba. */
const getClient = (id) =>
  db.getAsync(`SELECT id, name, type, timezone_offset, comanda_mode, auto_meal, uses_census,
                      code, auto_charge, charge_base_service, charge_extras_map,
                      charge_colacion_service, charge_double_areas, charge_bulk_map
                 FROM ${db.CLIENTS_TABLE} WHERE id=? AND active=1`, [id])

/* Servicio del catálogo de la unidad, por nombre. El precio se congela en la
   comanda, así que un cambio de tarifa no reescribe lo ya facturado. */
const findClientService = (clientId, name) =>
  db.getAsync(
    `SELECT st.name, st.price
       FROM client_services cs
       JOIN service_types st ON st.id = cs.service_type_id
      WHERE cs.client_id = ? AND st.name = ? AND st.active = 1`, [clientId, name])

// Solo la zona horaria (para la vista de ventanas)
const getClientTimezone = (id) =>
  db.getAsync(`SELECT timezone_offset FROM ${db.CLIENTS_TABLE} WHERE id=?`, [id])

// Identidad visual de sus reportes (ver lib/excelBrand.js)
const getClientBrand = (id) =>
  db.getAsync(`SELECT report_brand FROM ${db.CLIENTS_TABLE} WHERE id=?`, [id])

// `comanda_mode` lo usa el Excel Detallado para rotular la columna Piso/Cama.
const getClientName = (id) =>
  db.getAsync('SELECT name, comanda_mode FROM clients WHERE id=?', [id])

// Ventanas de servicio configuradas de la empresa
const getMealWindowRows = (clientId) =>
  db.allAsync('SELECT meal, start_time, lead_minutes FROM meal_windows WHERE client_id=?', [clientId])

// Alta/actualización de una ventana (upsert)
const upsertMealWindow = (clientId, meal, start, lead) =>
  db.runAsync(`
    MERGE INTO meal_windows AS t
    USING (SELECT ? AS client_id, ? AS meal, ? AS start_time, ? AS lead_minutes) AS s
    ON t.client_id = s.client_id AND t.meal = s.meal
    WHEN MATCHED THEN UPDATE SET start_time = s.start_time, lead_minutes = s.lead_minutes
    WHEN NOT MATCHED THEN INSERT (client_id, meal, start_time, lead_minutes)
      VALUES (s.client_id, s.meal, s.start_time, s.lead_minutes);`,
    [clientId, meal, start, lead])

// Paciente del censo (para que la comanda se ligue en vez de copiar el nombre).
// Se consulta desde este repo —y no desde patients.repo— para que el servicio de
// comandas no dependa de otro dominio; mismo criterio que `getClient`.
const getPatient = (clientId, patientId) =>
  db.getAsync(
    `SELECT id, name, birth_date, department, active
       FROM patients WHERE id=? AND client_id=?`, [patientId, clientId])

// Dieta válida para la unidad: la suya propia o una global
const findDiet = (dietId, clientId) =>
  db.getAsync('SELECT id, name FROM diets WHERE id=? AND active=1 AND (client_id=? OR client_id IS NULL)', [dietId, clientId])

// Inserta la comanda y devuelve el registro de db (con lastID).
// `confirmed_at` se pone con GETDATE() del servidor —no con una fecha del
// cliente— para que el sello de la revisión no dependa del reloj de la máquina
// que capturó. Queda NULL si la comanda no nació confirmada.
const insertComanda = (c) =>
  db.runAsync(`
    INSERT INTO comandas
      (client_id, client_name, bed_number, diet_id, diet_name, meal, comments, status, service_date, created_by, created_by_name,
       patient_id, patient_name, birth_date, department, consistency, double_portion, double_tray,
       confirmed_by, confirmed_by_name, confirmed_at, vale_authorized_by, bulk_qty, bulk_concept, vale_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?, ?, ?, CAST(? AS DATE), ?, ?, ?, ?,
            ?, ?, CASE WHEN ? = 1 THEN GETDATE() END, ?, ?, ?, ?)`,
    [c.client_id, c.client_name, c.bed_number, c.diet_id, c.diet_name, c.meal,
     c.comments, c.service_date, c.created_by, c.created_by_name,
     c.patient_id ?? null, c.patient_name, c.birth_date, c.department, c.consistency, c.double_portion, c.double_tray,
     c.confirmed_by ?? null, c.confirmed_by_name ?? null, c.confirmed_by ? 1 : 0,
     c.vale_authorized_by ?? null, c.bulk_qty ?? null, c.bulk_concept ?? null,
     c.vale_id ?? null])

// Comandas de una fecha de servicio. `date` llega siempre resuelto por el
// servicio, en la zona de la unidad (nunca GETDATE(): ver CLAUDE.md).
/* `sinForaneos` (solo Cocina): omite los vales de FORÁNEOS, que no se preparan ni se imprimen ahí (se cobran
   por comedor). Es opt-in: Comandas, el Dashboard y Vales siguen leyendo TODAS las comandas del día. */
const listComandas = (clientId, date, { sinForaneos = false } = {}) =>
  db.allAsync(`
    SELECT c.id, c.client_id, c.bed_number, c.diet_id, c.diet_name, c.meal, c.comments, c.status, c.service_date,
           c.created_by_name, c.created_at,
           c.patient_id, c.patient_name, c.birth_date, c.department, c.consistency, c.double_portion, c.double_tray,
           c.label_printed_at, c.confirmed_by_name, c.confirmed_at, c.vale_authorized_by, c.bulk_qty, c.bulk_concept,
           c.vale_id, v.folio AS vale_folio
    FROM comandas c
    LEFT JOIN vales v ON v.id = c.vale_id
    WHERE c.client_id=? AND c.service_date = CAST(? AS DATE)
    ${sinForaneos ? 'AND (c.bulk_concept IS NULL OR c.bulk_concept <> ?)' : ''}
    ORDER BY c.created_at DESC`,
    sinForaneos ? [clientId, date, CONCEPTO_FORANEOS] : [clientId, date])

// Historial: comandas de un rango, paginado. Ver CLAUDE.md → Historial de comandas.
const HISTORY_PAGE_SIZE = 100
const SIN_ACENTOS = 'COLLATE Latin1_General_CI_AI'   // buscar "gomez" encuentra "Gómez"

// WHERE compartido por la página y el conteo: si divergen, el total no cuadra
// con lo que se ve.
const historyWhere = ({ clientId, from, to, meal, source, tipo, q }) => {
  let where = 'WHERE c.client_id=?'
  const params = [clientId]
  if (from) { where += ' AND c.service_date >= CAST(? AS DATE)'; params.push(from) }
  if (to)   { where += ' AND c.service_date <= CAST(? AS DATE)'; params.push(to) }
  if (meal) { where += ' AND c.meal=?'; params.push(meal) }
  // El vale gana sobre el sello de revisión (un vale nunca sale del censo)
  if (source === 'vale')   where += ' AND c.vale_authorized_by IS NOT NULL'
  if (source === 'censo')  where += ' AND c.vale_authorized_by IS NULL AND c.confirmed_at IS NOT NULL'
  if (source === 'manual') where += ' AND c.vale_authorized_by IS NULL AND c.confirmed_at IS NULL'
  /* Tipo: «sin_foraneos» (Hospital en pantalla) = todo menos los vales de FORÁNEOS (que se cobran por comedor); «foraneos» = solo ellos.
     Es el mismo concepto que separa los reportes (ver sinForaneos). Sin tipo no filtra. */
  if (tipo === 'sin_foraneos') { where += ' AND (c.bulk_concept IS NULL OR c.bulk_concept <> ?)'; params.push(CONCEPTO_FORANEOS) }
  if (tipo === 'foraneos') { where += ' AND c.bulk_concept = ?';                              params.push(CONCEPTO_FORANEOS) }
  if (q) {
    // También el vale: su folio («V00002») y quien lo autorizó. Exige el LEFT JOIN a `vales`.
    where += ` AND (c.patient_name ${SIN_ACENTOS} LIKE ? OR c.department ${SIN_ACENTOS} LIKE ?
                    OR c.diet_name ${SIN_ACENTOS} LIKE ? OR c.bed_number ${SIN_ACENTOS} LIKE ?
                    OR v.folio ${SIN_ACENTOS} LIKE ? OR c.vale_authorized_by ${SIN_ACENTOS} LIKE ?)`
    params.push(...Array(6).fill(`%${q}%`))
  }
  return { where, params }
}

// `offset` se interpola por ser un entero ya calculado (igual que routes/audit.js);
// todo lo demás va parametrizado.
const historyRows = (filtros, offset = 0) => {
  const { where, params } = historyWhere(filtros)
  return db.allAsync(`
    SELECT c.id, c.client_id, c.service_date, c.meal, c.bed_number, c.patient_name,
           c.department, c.diet_name, c.consistency, c.double_portion, c.double_tray,
           c.comments, c.status, c.created_by_name, c.created_at,
           c.confirmed_by_name, c.confirmed_at, c.vale_authorized_by,
           -- Sin esto una colación sale en el historial sin su cantidad.
           c.bulk_qty, c.bulk_concept,
           c.vale_id, v.folio AS vale_folio
      FROM comandas c
      LEFT JOIN vales v ON v.id = c.vale_id ${where}
     ORDER BY c.service_date DESC, c.meal, c.patient_name, c.id
    OFFSET ${Math.max(0, Math.trunc(offset))} ROWS
     FETCH NEXT ${HISTORY_PAGE_SIZE} ROWS ONLY`, params)
}

// Total del rango completo (para el "1–100 de 340").
// ⚠️ Sin importes a propósito: lo facturable vive en comandaReport.service.js.
const historyCount = (filtros) => {
  const { where, params } = historyWhere(filtros)
  // El LEFT JOIN a `vales` es el mismo de historyRows: el WHERE busca por folio y sin él truena.
  return db.getAsync(
    `SELECT COUNT(*) AS total FROM comandas c LEFT JOIN vales v ON v.id = c.vale_id ${where}`, params)
}

// Asigna el servicio de facturación (nombre + precio congelado) a una comanda

/* ── Cargos de facturación (comanda_services) ────────────────────────────
   FUENTE DE VERDAD desde ago-2026. Las columnas `comandas.service_name` y
   `service_price` quedaron como LEGADO: se migraron a esta tabla al arrancar
   y ya no se leen ni se escriben. Una comanda puede tener varios cargos, y
   `qty` cubre la doble charola (2 × el mismo servicio). */
const listCharges = (clientId, comandaId) =>
  db.allAsync(
    `SELECT cs.id, cs.service_name, cs.service_price, cs.qty
       FROM comanda_services cs
       JOIN comandas c ON c.id = cs.comanda_id
      WHERE cs.comanda_id = ? AND c.client_id = ?
      ORDER BY cs.id`, [comandaId, clientId])

// Cargos de VARIAS comandas de un jalón (evita N+1 al listar el día)
const listChargesFor = (clientId, ids) =>
  ids.length
    ? db.allAsync(
        `SELECT cs.comanda_id, cs.service_name, cs.service_price, cs.qty
           FROM comanda_services cs
           JOIN comandas c ON c.id = cs.comanda_id
          WHERE c.client_id = ? AND cs.comanda_id IN (${ids.map(() => '?').join(',')})
          ORDER BY cs.id`, [clientId, ...ids])
    : Promise.resolve([])

const clearCharges = (clientId, comandaId) =>
  db.runAsync(
    `DELETE cs FROM comanda_services cs
       JOIN comandas c ON c.id = cs.comanda_id
      WHERE cs.comanda_id = ? AND c.client_id = ?`, [comandaId, clientId])

const addCharge = (comandaId, name, price, qty) =>
  db.runAsync(
    `INSERT INTO comanda_services (comanda_id, service_name, service_price, qty)
     VALUES (?, ?, ?, ?)`, [comandaId, name, Number(price) || 0, Math.max(1, Number(qty) || 1)])

const comandaExists = (clientId, id) =>
  db.getAsync('SELECT id FROM comandas WHERE id=? AND client_id=?', [id, clientId])

// Marca etiquetas como impresas (solo comandas de esa empresa)
const markPrinted = (clientId, ids) =>
  db.runAsync(
    `UPDATE comandas SET label_printed_at = GETDATE()
     WHERE client_id=? AND id IN (${ids.map(() => '?').join(',')})`,
    [clientId, ...ids])

// Filas para el reporte Excel (opcional por empresa y rango de fechas)
const reportRows = ({ clientId, from, to }) => {
  // bulk_qty: una colación son N raciones, no una comanda. Contarla de a una
  // la haría aparecer como si se hubiera servido una sola.
  let q = `SELECT meal, diet_name, status, service_date, bulk_qty,
             COALESCE(client_name, (SELECT name FROM clients WHERE id=c2.client_id)) as client_name,
             client_id as cid
           FROM comandas c2 WHERE 1=1${sinForaneos('c2.bulk_concept')}`
  const params = [CONCEPTO_FORANEOS]
  if (clientId) { q += ' AND client_id=?'; params.push(clientId) }
  if (from)     { q += ' AND service_date >= CAST(? AS DATE)'; params.push(from) }
  if (to)       { q += ' AND service_date <= CAST(? AS DATE)'; params.push(to) }
  q += ' ORDER BY service_date, meal'
  return db.allAsync(q, params)
}

// Filas detalladas (una por comanda) para el reporte Detallado
const detailRows = ({ clientId, from, to }) => {
  // Alias `c` y columnas calificadas: `vales` también tiene client_id y service_date.
  let where = `WHERE 1=1${sinForaneos('c.bulk_concept')}`
  const params = [CONCEPTO_FORANEOS]
  if (clientId) { where += ' AND c.client_id=?'; params.push(clientId) }
  if (from)     { where += ' AND c.service_date >= CAST(? AS DATE)'; params.push(from) }
  if (to)       { where += ' AND c.service_date <= CAST(? AS DATE)'; params.push(to) }
  return db.allAsync(
    `SELECT c.service_date, c.meal, c.patient_name, c.bed_number, c.department, c.diet_name,
            c.consistency, c.double_portion, c.double_tray, c.comments, c.created_by_name,
            c.bulk_qty, c.bulk_concept, v.folio AS vale_folio
     FROM comandas c
     LEFT JOIN vales v ON v.id = c.vale_id
     ${where}
     ORDER BY c.service_date, c.meal, c.patient_name`, params)
}

/* Filas para facturación: UNA POR CARGO, no por comanda. Una charola con dos
   conceptos aporta dos renglones, y `qty` multiplica (doble charola = 2).
   LEFT JOIN a propósito: las comandas sin cargo asignado tienen que seguir
   apareciendo en el bloque "Sin servicio asignar" para que se note el faltante. */
const billingRows = ({ clientId, from, to }) => {
  let where = `WHERE 1=1${sinForaneos('c.bulk_concept')}`
  const params = [CONCEPTO_FORANEOS]
  if (clientId) { where += ' AND c.client_id=?'; params.push(clientId) }
  if (from)     { where += ' AND c.service_date >= CAST(? AS DATE)'; params.push(from) }
  if (to)       { where += ' AND c.service_date <= CAST(? AS DATE)'; params.push(to) }
  return db.allAsync(
    `SELECT c.service_date, c.meal, c.diet_name,
            cs.service_name, cs.service_price, COALESCE(cs.qty, 1) AS qty
       FROM comandas c
       LEFT JOIN comanda_services cs ON cs.comanda_id = c.id
       ${where}
      ORDER BY c.service_date`, params)
}

module.exports = {
  getClient, getClientTimezone, getClientName, getClientBrand, getPatient, findClientService,
  getMealWindowRows, upsertMealWindow,
  findDiet, insertComanda, listComandas, markPrinted,
  historyRows, historyCount, HISTORY_PAGE_SIZE,
  listCharges, listChargesFor, clearCharges, addCharge, comandaExists,
  reportRows, detailRows, billingRows,
}
