// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de horarios de cobro — única capa que habla SQL para este dominio.
// `schedules` NO tiene client_id: un horario pertenece a un SERVICIO
// (service_types, catálogo global) y la empresa lo tiene por `client_services`.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Todos los horarios (solo para super_admin)
const listAll = () =>
  db.allAsync(`
    SELECT s.*, st.name as service_name
    FROM schedules s JOIN service_types st ON s.service_type_id = st.id
    ORDER BY s.service_type_id, s.day_of_week`)

// Solo los horarios de los servicios que la empresa tiene asignados
const listForClient = (clientId) =>
  db.allAsync(`
    SELECT s.*, st.name as service_name
    FROM schedules s
    JOIN service_types st ON s.service_type_id = st.id
    WHERE EXISTS (SELECT 1 FROM client_services cs
                  WHERE cs.client_id = ? AND cs.service_type_id = s.service_type_id)
    ORDER BY s.service_type_id, s.day_of_week`, [clientId])

const getById = (id) =>
  db.getAsync('SELECT id, service_type_id FROM schedules WHERE id=?', [id])

const clientHasService = async (clientId, serviceTypeId) =>
  !!(await db.getAsync(
    'SELECT 1 AS ok FROM client_services WHERE client_id=? AND service_type_id=?',
    [clientId, serviceTypeId]))

const insert = (h) =>
  db.runAsync(
    'INSERT INTO schedules (service_type_id, day_of_week, start_time, end_time) VALUES (?, ?, ?, ?)',
    [h.service_type_id, h.day_of_week, h.start_time, h.end_time])

const update = (id, h, active) =>
  db.runAsync(
    'UPDATE schedules SET service_type_id=?, day_of_week=?, start_time=?, end_time=?, active=? WHERE id=?',
    [h.service_type_id, h.day_of_week, h.start_time, h.end_time, active ?? 1, id])

const remove = (id) => db.runAsync('DELETE FROM schedules WHERE id=?', [id])

module.exports = { listAll, listForClient, getById, clientHasService, insert, update, remove }
