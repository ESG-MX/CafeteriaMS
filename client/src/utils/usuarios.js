/* Filtros de la lista de Usuarios del Sistema.
   Puras (sin React) para poder probarlas: vitest corre en node. */

/* Por empresa.
   · Sin empresa elegida ('' o null) → se ven todos.
   · Con empresa → solo las cuentas ligadas a esa unidad. Las cuentas del operador
     (super_admin) no tienen empresa, así que desaparecen al filtrar: es lo
     esperado, no un error. */
export function filtrarPorEmpresa(users, clientId) {
  if (clientId === '' || clientId == null) return users
  const id = String(clientId)
  return users.filter(u => u.client_id != null && String(u.client_id) === id)
}

/* Texto sin acentos ni mayúsculas, para que «maria» encuentre «María». */
const limpio = (v) => String(v ?? '')
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().trim()

/* Por usuario: busca en el nombre de usuario, el nombre de la persona y el correo.
   Texto vacío → se ven todos. */
export function buscarPorUsuario(users, texto) {
  const q = limpio(texto)
  if (!q) return users
  return users.filter(u =>
    limpio(u.username).includes(q) ||
    limpio(u.full_name).includes(q) ||
    limpio(u.email).includes(q))
}

/* Los dos filtros juntos: la empresa acota y el texto afina dentro de ella. */
export function filtrarUsuarios(users, { empresa = '', texto = '' } = {}) {
  return buscarPorUsuario(filtrarPorEmpresa(users, empresa), texto)
}

export const hayFiltro = ({ empresa = '', texto = '' } = {}) =>
  (empresa !== '' && empresa != null) || limpio(texto) !== ''
