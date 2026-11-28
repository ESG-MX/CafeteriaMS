// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de empleados — única capa que habla SQL para este dominio.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Empleados activos (básico) de una empresa
const listActiveBasic = (clientId) =>
  db.allAsync('SELECT id, employee_number, name FROM employees WHERE client_id=? AND active=1 ORDER BY name', [clientId])

// Acceso a servicios de todos los empleados de una empresa (para armar mapa)
const accessByClient = (clientId) =>
  db.allAsync(
    `SELECT esa.employee_id, esa.service_type_id, esa.enabled, esa.daily_limit, esa.weekly_limit
     FROM employee_service_access esa
     JOIN employees e ON esa.employee_id = e.id
     WHERE e.client_id=?`, [clientId])

/* 🔒 Columnas que SALEN en las listas y el detalle. Antes era `e.*`, que arrastraba
   `biometric_template` —la plantilla de la huella, NVARCHAR(MAX)— de cada empleado a
   cualquier rol con la pantalla de Empleados (el admin de la empresa), y a la
   respuesta de GET /employees. La plantilla solo la necesita el cobro biométrico, que
   la pide por GET /employees/biometric-templates (solo scanner). Aquí solo viaja si
   TIENE o no (`has_biometric`), que es lo que la pantalla necesita. Una columna nueva
   en `employees` se agrega AQUÍ a propósito: un `e.*` la sacaría sin que nadie decida. */
const COLUMNAS_EMPLEADO = `e.id, e.employee_number, e.name, e.email, e.department, e.position,
  e.client_id, e.active, e.created_at, e.external_employee_id,
  CASE WHEN e.biometric_template IS NULL THEN 0 ELSE 1 END AS has_biometric`

// Lista completa con nombre de empresa (clientId null = todas)
const listWithClient = (clientId) => {
  let q = `SELECT ${COLUMNAS_EMPLEADO}, c.name as client_name FROM employees e LEFT JOIN clients c ON e.client_id = c.id`
  const params = []
  if (clientId) { q += ' WHERE e.client_id = ?'; params.push(clientId) }
  q += ' ORDER BY e.name'
  return db.allAsync(q, params)
}

// Servicios activos contratados por la empresa
const servicesForClient = (clientId) =>
  db.allAsync(
    `SELECT st.id, st.name FROM service_types st
     JOIN client_services cs ON cs.service_type_id = st.id
     WHERE cs.client_id=? AND cs.active=1 AND st.active=1 ORDER BY st.id`, [clientId])

// Filas de acceso completas (para plantilla de servicios)
const accessRowsByClient = (clientId) =>
  db.allAsync(
    `SELECT esa.* FROM employee_service_access esa
     JOIN employees e ON esa.employee_id = e.id
     WHERE e.client_id=?`, [clientId])

// Plantillas biométricas (id + template, sin datos personales) para el scanner
const biometricTemplates = (clientId) =>
  db.allAsync(
    `SELECT id, biometric_template FROM employees
     WHERE client_id=? AND active=1 AND biometric_template IS NOT NULL`, [clientId])

const getByIdWithClient = (id) =>
  db.getAsync(
    `SELECT ${COLUMNAS_EMPLEADO}, c.name as client_name FROM employees e LEFT JOIN clients c ON e.client_id = c.id WHERE e.id = ?`, [id])

const accessByEmployee = (id) =>
  db.allAsync(
    `SELECT esa.*, st.name as service_name FROM employee_service_access esa
     JOIN service_types st ON esa.service_type_id = st.id WHERE esa.employee_id = ?`, [id])

const getClientIdOf = (id) =>
  db.getAsync('SELECT client_id FROM employees WHERE id=?', [id])

const findActiveByNumber = (number, clientId) =>
  db.getAsync('SELECT id, external_employee_id FROM employees WHERE employee_number=? AND client_id=? AND active=1', [number, clientId])

const findInactiveByNumber = (number, clientId) =>
  db.getAsync('SELECT id, name FROM employees WHERE employee_number=? AND client_id=? AND active=0', [number, clientId])

// Quién tiene ya ese id del lector (activo, misma empresa), sin contar a `exceptoId`.
// Es la misma regla que el índice UQ_employees_external, para poder avisar CON NOMBRE.
const findActiveByExternalId = (externalId, clientId, exceptoId = 0) =>
  db.getAsync(
    'SELECT id, employee_number, name FROM employees WHERE external_employee_id=? AND client_id=? AND active=1 AND id<>?',
    [externalId, clientId, exceptoId])

/* `external_employee_id` solo viaja aquí si el servicio lo decide (rol del operador/ADC).
   Sin él la columna queda en NULL. La carga masiva solo lo manda si la fila trae la columna
   «ID Biometrico» y quien sube el archivo es del operador/ADC. */
const insert = (e) =>
  db.runAsync(
    `INSERT INTO employees (employee_number, name, email, department, position, client_id, external_employee_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [e.employee_number, e.name, e.email, e.department, e.position, e.client_id,
     e.external_employee_id ?? null])

// Actualización completa (PUT normal)
const update = (id, e) =>
  db.runAsync(
    'UPDATE employees SET employee_number=?, name=?, email=?, department=?, position=?, client_id=?, active=? WHERE id=?',
    [e.employee_number, e.name, e.email, e.department, e.position, e.client_id, e.active, id])

// Actualización de perfil (carga masiva): conserva el número y reactiva
const updateProfile = (id, e) =>
  db.runAsync(
    'UPDATE employees SET name=?, email=?, department=?, position=?, active=1 WHERE id=?',
    [e.name, e.email, e.department, e.position, id])

/* Setter PROPIO, fuera del UPDATE general: un PUT que no mande el campo (el botón
   de activar/desactivar, otro cliente de la API) no puede dejarlo en NULL. */
const setExternalId = (id, externalId) =>
  db.runAsync('UPDATE employees SET external_employee_id=? WHERE id=?', [externalId, id])

const setBiometric = (id, tpl) =>
  db.runAsync('UPDATE employees SET biometric_template=? WHERE id=?', [tpl, id])

const clearBiometric = (id) =>
  db.runAsync('UPDATE employees SET biometric_template=NULL WHERE id=?', [id])

// Upsert de acceso a un servicio para un empleado
const upsertAccess = (employeeId, serviceTypeId, enabled, daily, weekly) =>
  db.runAsync(
    `MERGE INTO employee_service_access AS t
     USING (SELECT ? AS employee_id, ? AS service_type_id,
                   ? AS enabled, ? AS daily_limit, ? AS weekly_limit) AS s
     ON t.employee_id = s.employee_id AND t.service_type_id = s.service_type_id
     WHEN MATCHED THEN
       UPDATE SET enabled=s.enabled, daily_limit=s.daily_limit, weekly_limit=s.weekly_limit
     WHEN NOT MATCHED THEN
       INSERT (employee_id,service_type_id,enabled,daily_limit,weekly_limit)
       VALUES (s.employee_id,s.service_type_id,s.enabled,s.daily_limit,s.weekly_limit);`,
    [employeeId, serviceTypeId, enabled, daily, weekly])

/* Varias autorizaciones en UN solo MERGE.
   🚨 Antes era un MERGE por celda con await en serie: 195 empleados x 6
   servicios = 1,170 viajes a Azure SQL dentro de una sola petición HTTP, y
   App Service la corta a los 230 s. El guardado moría a la mitad y el usuario
   veía que "no se guardaban" los límites.
   ⚠️ El lote va de 200 porque SQL Server admite 2,100 parámetros y aquí son 5
   por fila (200 x 5 = 1,000, con margen de sobra). */
const LOTE_ACCESO = 200

const upsertAccessBatch = async (filas) => {
  /* MERGE truena si el origen trae la misma llave dos veces
     ("attempted to UPDATE the same row more than once"), así que se deduplica:
     gana la última, igual que si se hubieran escrito en serie. */
  const porLlave = new Map()
  for (const f of filas) porLlave.set(`${f.employee_id}:${f.service_type_id}`, f)
  const unicas = [...porLlave.values()]

  for (let i = 0; i < unicas.length; i += LOTE_ACCESO) {
    const trozo = unicas.slice(i, i + LOTE_ACCESO)
    await db.runAsync(
      `MERGE INTO employee_service_access AS t
       USING (VALUES ${trozo.map(() => '(?,?,?,?,?)').join(',')})
          AS s(employee_id, service_type_id, enabled, daily_limit, weekly_limit)
       ON t.employee_id = s.employee_id AND t.service_type_id = s.service_type_id
       WHEN MATCHED THEN
         UPDATE SET enabled=s.enabled, daily_limit=s.daily_limit, weekly_limit=s.weekly_limit
       WHEN NOT MATCHED THEN
         INSERT (employee_id,service_type_id,enabled,daily_limit,weekly_limit)
         VALUES (s.employee_id,s.service_type_id,s.enabled,s.daily_limit,s.weekly_limit);`,
      trozo.flatMap(f => [f.employee_id, f.service_type_id, f.enabled, f.daily_limit, f.weekly_limit]))
  }
  return unicas.length
}

const listActiveIdNumber = (clientId) =>
  db.allAsync('SELECT id, employee_number FROM employees WHERE client_id=? AND active=1', [clientId])

const deactivate = (id) =>
  db.runAsync('UPDATE employees SET active=0 WHERE id=?', [id])

/* Cuáles de estos ids de empleado son de la empresa. Es lo que permite a las
   escrituras por LOTE comprobar pertenencia sin una consulta por empleado.
   Va en trozos de 1,000 por el tope de 2,100 parámetros de SQL Server. */
const idsDeEmpresa = async (ids, clientId) => {
  const unicos = [...new Set(ids.map(Number))]
  const propios = new Set()
  for (let i = 0; i < unicos.length; i += 1000) {
    const trozo = unicos.slice(i, i + 1000)
    const filas = await db.allAsync(
      `SELECT id FROM employees WHERE client_id=? AND id IN (${trozo.map(() => '?').join(',')})`,
      [clientId, ...trozo])
    filas.forEach(f => propios.add(Number(f.id)))
  }
  return propios
}

module.exports = {
  COLUMNAS_EMPLEADO, idsDeEmpresa,
  listActiveBasic, accessByClient, listWithClient, servicesForClient, accessRowsByClient,
  biometricTemplates, getByIdWithClient, accessByEmployee, getClientIdOf,
  findActiveByNumber, findInactiveByNumber, findActiveByExternalId, insert, update, updateProfile,
  setExternalId, setBiometric, clearBiometric, upsertAccess, upsertAccessBatch, listActiveIdNumber, deactivate,
}
