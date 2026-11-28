// ─────────────────────────────────────────────────────────────────────────
// SQL de empresas/unidades. Solo queries.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')
const T = () => db.CLIENTS_TABLE

/* Listado PÚBLICO (lo pide el login, sin token): solo lo que arma el selector.
   🚨 `WHERE active=1` es contrato — el cliente ya no filtra por su cuenta.
   Lo fija server/routes/clients.test.js. */
const listActive = () =>
  db.allAsync(`SELECT id, name, active, type, code, group_name, state
                 FROM ${T()} WHERE active=1 ORDER BY name`)

/* Admin — TODAS, con las columnas de configuración por unidad: el modal de
   Clientes inicializa su formulario con esta fila y la reenvía completa en el
   PUT. Si faltan aquí, el PUT las manda vacías y el servidor las resetea. */
const listAll = () =>
  db.allAsync(`SELECT id, name, active, type, code, group_name, state,
                      comanda_mode, ticket_template, manages_diets, auto_meal,
                      uses_census, kitchen_print_mode, week_mode
                 FROM ${T()} ORDER BY active DESC, name`)

const getById = (id) => db.getAsync(`SELECT * FROM ${T()} WHERE id = ?`, [id])
const getName = (id) => db.getAsync(`SELECT name FROM ${T()} WHERE id=?`, [id])

const servicesOf = (id) =>
  db.allAsync(
    `SELECT cs.*, st.name as service_name, st.price as service_price,
            st.description as service_description, st.active as service_active
       FROM client_services cs
       JOIN service_types st ON cs.service_type_id = st.id
      WHERE cs.client_id = ? AND cs.active=1`, [id])

const insert = ({ name, code, group_name, state, type }) =>
  db.runAsync(`INSERT INTO ${T()} (name, code, group_name, state, type)
               VALUES (?, ?, ?, ?, ?)`,
    [name, code, group_name, state, type])

// Número de empleado habilitado por default en cada empresa nueva
const ensureDefaultScanMethod = (id) =>
  db.runAsync(
    `IF NOT EXISTS (SELECT 1 FROM client_scan_methods WHERE client_id=? AND method='employee_number')
       INSERT INTO client_scan_methods (client_id, method, enabled) VALUES (?, 'employee_number', 1)`,
    [id, id])

/* ⚠️ Identidad y módulos de la unidad, NADA más. `ticket_template` y
   `kitchen_print_mode` NO se tocan aquí: se administran en Configuración. Si
   volvieran a esta consulta, editar el nombre de una empresa desde Clientes
   resetearía la impresión de su cocina sin que nadie lo note. */
const update = (id, c) =>
  db.runAsync(
    `UPDATE ${T()} SET name=?, code=?, group_name=?, state=?, active=?, type=?,
                       comanda_mode=?, manages_diets=?, auto_meal=?, uses_census=?
      WHERE id=?`,
    [c.name, c.code, c.group_name, c.state, c.active, c.type,
     c.comanda_mode, c.manages_diets, c.auto_meal, c.uses_census, id])

const setActive = (id, v) =>
  db.runAsync(`UPDATE ${T()} SET active = ? WHERE id = ?`, [v, id])

/* ── AJUSTES DE OPERACIÓN ──────────────────────────────────────────────────
   Un solo UPDATE con las columnas que vengan, en vez de uno por bloque: al
   guardar Facturación se tocaban dos tablas de ida y vuelta y nada garantizaba
   que se aplicaran ambas.
   🚨 Los nombres de columna se arman con interpolación, así que van contra una
   lista CERRADA: una clave de más aquí es SQL que alguien más eligió. */
const COLUMNAS_AJUSTE = Object.freeze([
  'kitchen_print_mode', 'ticket_template', 'report_brand', 'week_mode',
  'auto_charge', 'charge_base_service', 'charge_colacion_service',
  'charge_extras_map', 'charge_double_areas', 'charge_bulk_map',
  'silent_print', 'print_ticket', 'timezone_offset', 'close_time',
  'operating_day_start', 'shows_employee_detail',
])

const updateSettings = (id, patch) => {
  const cols = Object.keys(patch)
  const invalida = cols.find(c => !COLUMNAS_AJUSTE.includes(c))
  if (invalida) throw new Error(`Columna de ajuste no permitida: ${invalida}`)
  if (!cols.length) return Promise.resolve()
  return db.runAsync(
    `UPDATE ${T()} SET ${cols.map(c => `${c}=?`).join(', ')} WHERE id=?`,
    [...cols.map(c => patch[c]), id])
}

// ── Borrado definitivo ────────────────────────────────────────────────────
const contarDependientes = async (id) => {
  const n = async (t) => (await db.getAsync(`SELECT COUNT(*) AS n FROM ${t} WHERE client_id=?`, [id]))?.n ?? 0
  return { empleados: await n('employees'), cobros: await n('purchases'), comandas: await n('comandas') }
}

// Dependientes desechables: la empresa ya se comprobó vacía de datos reales.
const borrarConDependientes = async (id) => {
  for (const t of ['client_services', 'client_scan_methods', 'meal_windows', 'beds', 'users'])
    await db.runAsync(`DELETE FROM ${t} WHERE client_id=?`, [id])
  await db.runAsync(`DELETE FROM ${T()} WHERE id=?`, [id])
}

// ── Servicios contratados ─────────────────────────────────────────────────
/* 🚨 `grupo` distingue tres cosas: `undefined` = NO TOCAR (los otros dos
   formularios que llaman aquí —el toggle de «Solo empleados autorizados» y el
   alta— no lo conocen, y sin esto cada guardado lo borraría en silencio),
   `null` = quitarlo y un texto = asignarlo. */
const upsertService = (id, serviceTypeId, daily, weekly, requiresAccess = 0, grupo = undefined) =>
  db.runAsync(
    `MERGE INTO client_services AS t
     USING (SELECT ? AS client_id, ? AS service_type_id,
                   ? AS daily_limit, ? AS weekly_limit,
                   ? AS requires_access,
                   CAST(? AS NVARCHAR(30)) AS consumption_group, ? AS set_group) AS s
     ON t.client_id = s.client_id AND t.service_type_id = s.service_type_id
     WHEN MATCHED THEN
       UPDATE SET daily_limit = s.daily_limit, weekly_limit = s.weekly_limit,
                  requires_access = s.requires_access, active = 1,
                  consumption_group = CASE WHEN s.set_group = 1
                                           THEN s.consumption_group ELSE t.consumption_group END
     WHEN NOT MATCHED THEN
       INSERT (client_id, service_type_id, daily_limit, weekly_limit, requires_access, consumption_group)
       VALUES (s.client_id, s.service_type_id, s.daily_limit, s.weekly_limit, s.requires_access,
               s.consumption_group)
     OUTPUT INSERTED.id AS lastID;`,
    [id, serviceTypeId, daily, weekly, requiresAccess, grupo ?? null, grupo === undefined ? 0 : 1])

const removeService = (id, sid) =>
  db.runAsync('DELETE FROM client_services WHERE client_id=? AND service_type_id=?', [id, sid])

// ── Métodos de cobro ──────────────────────────────────────────────────────
const scanMethodsOf = (id) =>
  db.allAsync('SELECT method, enabled FROM client_scan_methods WHERE client_id=?', [id])

const upsertScanMethod = (id, method, enabled) =>
  db.runAsync(
    `MERGE INTO client_scan_methods AS t
     USING (SELECT ? AS client_id, ? AS method, ? AS enabled) AS s
     ON t.client_id = s.client_id AND t.method = s.method
     WHEN MATCHED THEN UPDATE SET enabled = s.enabled
     WHEN NOT MATCHED THEN INSERT (client_id, method, enabled)
       VALUES (s.client_id, s.method, s.enabled);`,
    [id, method, enabled])

module.exports = {
  listActive, listAll, getById, getName, servicesOf,
  insert, ensureDefaultScanMethod, update, setActive, updateSettings,
  contarDependientes, borrarConDependientes,
  upsertService, removeService,
  scanMethodsOf, upsertScanMethod,
  COLUMNAS_AJUSTE,
}
