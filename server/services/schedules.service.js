// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de horarios de cobro. Existe por UNA regla que se quiere probar sin
// levantar Express: quién puede tocar el horario de qué servicio.
//
// 🚨 La tabla `schedules` no tiene client_id y los servicios son un catálogo
// GLOBAL. Antes cualquier admin_empresa podía crear, reescribir o borrar el
// horario de cualquier servicio por su id —incluido uno que su empresa ni tiene—
// y eso rompe el cobro de otra empresa (el servicio deja de existir a esa hora).
// Hoy un usuario que no es super_admin solo toca horarios de servicios que su
// empresa tiene asignados en `client_services`.
//
// ⚠️ Un servicio COMPARTIDO entre empresas (p. ej. el de una unidad dual) sigue
// afectando a todas las que lo tienen: eso es de cómo está modelado el catálogo
// (ver CLAUDE.md → "Un servicio sirve a comedor Y a hospital"). Si una unidad
// necesita otro horario, crea su propio servicio.
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/schedules.repo')
const { validarHorario } = require('../lib/horarios')

const httpError = (status, message) => Object.assign(new Error(message), { status })

const esOperador = (user) => user?.role === 'super_admin'

// Sin empresa en la sesión no hay a qué acotar: se niega, no se deja pasar.
async function exigirServicioDeLaEmpresa(user, serviceTypeId) {
  if (esOperador(user)) return
  if (!user?.client_id) throw httpError(403, 'Tu sesión no está ligada a una empresa')
  if (!(await repo.clientHasService(user.client_id, serviceTypeId)))
    throw httpError(403, 'Ese servicio no pertenece a tu empresa')
}

async function list(user) {
  if (esOperador(user)) return repo.listAll()
  if (!user?.client_id) throw httpError(403, 'Tu sesión no está ligada a una empresa')
  return repo.listForClient(user.client_id)
}

async function create(user, body) {
  const h = validarHorario(body)
  await exigirServicioDeLaEmpresa(user, h.service_type_id)
  const r = await repo.insert(h)
  return { id: r.lastID, horario: h }
}

async function update(user, id, body) {
  const h = validarHorario(body)
  const actual = await repo.getById(id)
  if (!actual) throw httpError(404, 'Horario no encontrado')
  // El horario de hoy Y el servicio al que se quiere mover (el PUT puede cambiarlo)
  await exigirServicioDeLaEmpresa(user, actual.service_type_id)
  if (Number(h.service_type_id) !== Number(actual.service_type_id))
    await exigirServicioDeLaEmpresa(user, h.service_type_id)
  await repo.update(id, h, body.active)
  return { horario: h }
}

async function remove(user, id) {
  const actual = await repo.getById(id)
  if (!actual) throw httpError(404, 'Horario no encontrado')
  await exigirServicioDeLaEmpresa(user, actual.service_type_id)
  await repo.remove(id)
}

module.exports = { list, create, update, remove, exigirServicioDeLaEmpresa }
