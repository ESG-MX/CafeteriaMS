// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO del censo de pacientes — ÚNICA capa que habla SQL del dominio.
// No conoce req/res ni reglas de negocio; solo lee/escribe en la BD.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Sin `bed_number`: el censo no lleva cama (no es requisito del cliente). Las
// bases creadas antes de quitarlo conservan la columna, sin usarse.
const COLS = `id, client_id, name, birth_date, department, active,
              admitted_at, discharge_date, discharge_time, discharged_at, notes,
              created_by_name, created_at, updated_at`

/* Colación que ignora acentos Y mayúsculas (CI = case, AI = accent).
   La de Azure suele ser *_CI_AS: insensible a mayúsculas pero SENSIBLE a
   acentos, así que 'Gomez' no casaba con 'Gómez' y la carga masiva insertaba un
   paciente duplicado. Un censo lo teclean varias personas: son la misma. */
const SIN_ACENTOS = 'COLLATE Latin1_General_CI_AI'

// Unidad (para validar tipo hospital + que lleve censo)
const getClient = (id) =>
  db.getAsync(`SELECT id, name, type, timezone_offset, uses_census FROM ${db.CLIENTS_TABLE} WHERE id=? AND active=1`, [id])

// Padrón de la unidad. `all=1` incluye las bajas (para reactivar un reingreso).
const list = (clientId, { all = false, search = '' } = {}) => {
  let q = `SELECT ${COLS} FROM patients WHERE client_id=?`
  const params = [clientId]
  if (!all) q += ' AND active=1'
  // Buscar "gomez" tiene que encontrar a "Gómez"
  if (search) { q += ` AND name ${SIN_ACENTOS} LIKE ?`; params.push(`%${search}%`) }
  // Activos primero; dentro, alfabético — el padrón se lee, no se pagina
  q += ' ORDER BY active DESC, name'
  return db.allAsync(q, params)
}

const getById = (clientId, id) =>
  db.getAsync(`SELECT ${COLS} FROM patients WHERE id=? AND client_id=?`, [id, clientId])

// Mismo paciente ya registrado en la unidad (para no duplicar en un reingreso).
// Casa por nombre + fecha de nacimiento: es lo más estable que captura el censo.
const findExisting = (clientId, name, birthDate) =>
  db.getAsync(
    `SELECT ${COLS} FROM patients
     WHERE client_id=? AND name ${SIN_ACENTOS} = ?
       AND ${birthDate ? 'birth_date=CAST(? AS DATE)' : 'birth_date IS NULL'}`,
    birthDate ? [clientId, name, birthDate] : [clientId, name])

const insert = (p) =>
  db.runAsync(
    `INSERT INTO patients
       (client_id, name, birth_date, department, admitted_at, discharge_date, discharge_time, notes, created_by, created_by_name)
     VALUES (?, ?, CAST(? AS DATE), ?, CAST(? AS DATE), CAST(? AS DATE), ?, ?, ?, ?)`,
    [p.client_id, p.name, p.birth_date, p.department,
     p.admitted_at, p.discharge_date, p.discharge_time ?? null,
     p.notes, p.created_by, p.created_by_name])

const update = (clientId, id, p) =>
  db.runAsync(
    `UPDATE patients
        SET name=?, birth_date=CAST(? AS DATE), department=?,
            discharge_date=CAST(? AS DATE), discharge_time=?, notes=?, updated_at=GETDATE()
      WHERE id=? AND client_id=?`,
    [p.name, p.birth_date, p.department, p.discharge_date,
     p.discharge_time ?? null, p.notes, id, clientId])

/* Refresco de datos desde la carga masiva. A diferencia de `update`, NO toca
   la baja programada ni su hora: el Excel del censo no las trae y ponerlas en
   NULL borraría lo que se programó desde la pantalla. */
/* Carga masiva: toca SOLO lo que el Excel trae. ⚠️ `notes` y las columnas de
   baja quedan fuera a propósito — mencionarlas aquí las borraría en cada carga. */
const updateProfile = (clientId, id, p) =>
  db.runAsync(
    `UPDATE patients
        SET name=?, birth_date=CAST(? AS DATE), department=?, updated_at=GETDATE()
      WHERE id=? AND client_id=?`,
    [p.name, p.birth_date, p.department, id, clientId])

// Baja: conserva la fila (histórico de comandas) y deja de generar comandas.
const discharge = (clientId, id, when) =>
  db.runAsync(
    `UPDATE patients SET active=0, discharged_at=CAST(? AS DATE), updated_at=GETDATE()
      WHERE id=? AND client_id=?`, [when, id, clientId])

/* Reingreso: se REACTIVA la misma fila (decisión del cliente). Se pisa la fecha
   de ingreso y se limpia la baja efectiva — empieza un internamiento NUEVO.
   También se refrescan nombre, nacimiento, área y notas: al volver puede llegar
   a otra área, y la baja programada del internamiento anterior no aplica. */
const readmit = (clientId, id, p) =>
  db.runAsync(
    `UPDATE patients
        SET active=1, admitted_at=CAST(? AS DATE), discharged_at=NULL,
            name=?, birth_date=CAST(? AS DATE), department=?,
            discharge_date=CAST(? AS DATE), discharge_time=?, notes=?, updated_at=GETDATE()
      WHERE id=? AND client_id=?`,
    [p.admitted_at, p.name, p.birth_date, p.department,
     p.discharge_date ?? null, p.discharge_time ?? null, p.notes ?? null, id, clientId])

// Pacientes que deben generar comanda en una fecha: activos, ya ingresados y
// sin baja programada anterior o igual a ese día.
/* Pacientes que reciben comanda ese día.
   El día de la baja programada entran SOLO si tienen hora de salida: el
   servicio decide después qué comidas alcanzan según la ventana de cada una. */
const activeOn = (clientId, ymd) =>
  db.allAsync(
    `SELECT ${COLS} FROM patients
      WHERE client_id=? AND active=1
        AND (admitted_at IS NULL OR admitted_at <= CAST(? AS DATE))
        AND (discharge_date IS NULL
             OR discharge_date > CAST(? AS DATE)
             OR (discharge_date = CAST(? AS DATE) AND discharge_time IS NOT NULL))
      ORDER BY department, name`,
    [clientId, ymd, ymd, ymd])

/* Última comanda de CADA paciente, en una sola consulta (antes era una por
   paciente: con 500 internados eran 500 viajes a Azure SQL).
   El JOIN con `patients` acota al internamiento ACTUAL — es lo que impide
   arrastrar la dieta de un internamiento viejo. */
const lastComandaByPatient = (clientId) =>
  db.allAsync(
    `SELECT patient_id, diet_id, diet_name, consistency
       FROM (
         SELECT c.patient_id, c.diet_id, c.diet_name, c.consistency,
                ROW_NUMBER() OVER (PARTITION BY c.patient_id
                                   ORDER BY c.service_date DESC, c.id DESC) AS rn
           FROM comandas c
           JOIN patients p ON p.id = c.patient_id
          WHERE c.client_id = ? AND c.patient_id IS NOT NULL
            AND (p.admitted_at IS NULL OR c.service_date >= p.admitted_at)
       ) t
      WHERE rn = 1`, [clientId])

module.exports = {
  getClient, list, getById, findExisting,
  insert, update, updateProfile, discharge, readmit,
  activeOn, lastComandaByPatient,
}
