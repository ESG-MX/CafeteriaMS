// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de autenticación — reglas de login, sesión y contraseña.
// No conoce req/res. Ver CLAUDE.md → Control de usuarios.
// ─────────────────────────────────────────────────────────────────────────
const bcrypt = require('bcrypt')
const repo   = require('../repositories/users.repo')
const { sinPuerto } = require('../lib/ip')
const { tieneEmpresasAsignadas } = require('../lib/permissions')

// Bloqueo por CUENTA (el limitador de index.js es por IP y no cubre lo mismo).
const MAX_INTENTOS  = 5
const BLOQUEO_MIN   = 15
// Un token nuevo cada ≤5 min: dos orígenes distintos dentro de esta ventana son
// dos sesiones simultáneas, no un cambio de red.
const CONCURRENCIA_MIN = 10
// A partir de aquí la pantalla de Usuarios marca la contraseña como vieja.
const PASSWORD_VIEJA_DIAS = 180

const httpError = (status, message, extra = {}) =>
  Object.assign(new Error(message), { status, ...extra })

// Mismo mensaje para "no existe" y "contraseña mal": no se confirma qué usuarios hay.
const CREDENCIALES = 'Usuario o contraseña incorrectos'

/* 🚨 Cómo nombrar un intento fallido sin filtrar una contraseña.
   Hay quien teclea su contraseña en el campo de usuario; ese valor NO casa con
   ninguna cuenta, así que solo se escribe tal cual cuando la cuenta existe.
   Para detectar bots basta el conteo y la IP, no la cadena exacta. */
const describirIntento = (username, existe) =>
  existe ? `"${username}"` : `un usuario inexistente (${String(username ?? '').length} caracteres)`

const minutosDesde = (fecha) =>
  fecha ? (Date.now() - new Date(fecha).getTime()) / 60000 : Infinity

const payloadDe = (user, client) => ({
  id: user.id, username: user.username, role: user.role,
  // Nombre de la persona. Va en el token porque lo firma quien recibe una
  // charola (Frente 3) y lo muestra la barra: pedirlo aparte sería un viaje más.
  full_name: user.full_name ?? null,
  client_id: client?.id ?? user.client_id ?? null,
  client_name: client?.name ?? user.client_name ?? null,
  client_type: client?.type ?? user.client_type ?? null,
  manages_diets: (client?.manages_diets ?? user.manages_diets) ? 1 : 0,
  uses_census:   (client?.uses_census   ?? user.uses_census)   ? 1 : 0,
  report_brand:  (client?.report_brand  ?? user.report_brand)  || 'operador',
  token_version: user.token_version || 0,
})

/**
 * Verifica credenciales y devuelve el usuario. Lanza httpError si no procede.
 * `bloqueado` en el error permite al route auditarlo aparte.
 */
async function verificar(username, password, ip) {
  if (!username || !password) throw httpError(400, 'Usuario y contraseña requeridos')

  const user = await repo.findByUsername(username)
  if (!user) throw httpError(401, CREDENCIALES)

  /* El bloqueo se revisa ANTES de la contraseña: si no, una cuenta bloqueada
     con la clave correcta entraría igual. Caduca solo — así nadie puede dejar
     fuera a super_admin de forma permanente reventándole la contraseña. */
  const restan = user.locked_until ? -minutosDesde(user.locked_until) : 0
  if (restan > 0)
    throw httpError(423, `Cuenta bloqueada por intentos fallidos. Intenta en ${Math.ceil(restan)} min.`)

  if (user.active === 0) throw httpError(401, CREDENCIALES)

  if (!await bcrypt.compare(password, user.password)) {
    const fallos = (user.failed_attempts || 0) + 1
    const bloquear = fallos >= MAX_INTENTOS
    await repo.registrarFallo(user.id, bloquear ? new Date(Date.now() + BLOQUEO_MIN * 60000) : null)
    throw httpError(401, CREDENCIALES, { bloqueado: bloquear, usuario: user })
  }

  await repo.limpiarFallos(user.id)
  await repo.marcarLogin(user.id, ip)
  return user
}

// Payload de sesión. super_admin elige empresa; el resto la trae de su cuenta.
const sesionDe = (user, client) => payloadDe(user, client)

/* Empresa con la que entra una cuenta de empresas asignadas: la primera por
   nombre. No elige al entrar —con decenas de empresas un selector de login no
   sirve y ya tiene el cambiador de la barra—. Sin ninguna asignada NO entra:
   un token sin empresa vería solo lo transversal y sin saber de quién. */
async function empresaInicial(userId) {
  const [primera] = await repo.empresasAsignadas(userId)
  if (!primera)
    throw httpError(403, 'Tu cuenta no tiene empresas asignadas. Pídele a un administrador que te asigne al menos una.')
  return repo.getClientActivo(primera.id)
}

/* Cambia la empresa de trabajo de una cuenta de empresas asignadas y devuelve el
   payload nuevo (el route lo firma). 🚨 La ÚNICA validación de a cuál puede
   pasar es la tabla user_clients: el body solo propone. La cuenta y su versión
   de token se revalidan igual que en /renew, para que cambiar de empresa no sea
   una vía para resucitar una sesión revocada. */
async function cambiarEmpresa(sesion, clientId) {
  if (!tieneEmpresasAsignadas(sesion.role))
    throw httpError(403, 'Tu perfil no cambia de empresa')
  const id = Number(clientId)
  if (!Number.isInteger(id) || id <= 0) throw httpError(400, 'Empresa no válida')

  const estado = await repo.getSessionState(sesion.id)
  if (!estado || estado.active === 0)
    throw httpError(401, 'Tu cuenta ya no está activa — vuelve a iniciar sesión')
  if ((estado.token_version || 0) !== (sesion.token_version || 0))
    throw httpError(401, 'Tu sesión se cerró desde otro lugar — vuelve a iniciar sesión')

  if (!await repo.estaAsignada(sesion.id, id))
    throw httpError(403, 'No tienes acceso a esa empresa')
  const client = await repo.getClientActivo(id)
  if (!client) throw httpError(403, 'No tienes acceso a esa empresa')

  const user = await repo.getById(sesion.id)
  return payloadDe({ ...user, role: estado.role || user.role }, client)
}

/**
 * Revalida y refresca la sesión. Devuelve { payload, concurrente }.
 * `concurrente` avisa de dos orígenes distintos usando la misma cuenta.
 */
async function renovar(sesion, ip, { vencido = false } = {}) {
  let estado
  try {
    estado = await repo.getSessionState(sesion.id)
  } catch (e) {
    /* 🚨 Si el pase venía VENCIDO, la comprobación contra la base no se puede
       saltar: sería la forma de canjear un token muerto sin que nadie revise
       la cuenta. Esa sesión ya estaba caducada — conservarla es inventarla. */
    if (vencido) throw httpError(401, 'No se pudo validar la sesión — vuelve a iniciar sesión')
    // Base caída con pase vigente: se conserva (caduca sola en ≤30 min). Es decisión.
    return { payload: { ...limpio(sesion) }, concurrente: false }
  }

  if (!estado || estado.active === 0)
    throw httpError(401, 'Tu cuenta ya no está activa — vuelve a iniciar sesión')
  if ((estado.token_version || 0) !== (sesion.token_version || 0))
    throw httpError(401, 'Tu sesión se cerró desde otro lugar — vuelve a iniciar sesión')

  /* Sesión concurrente: la misma cuenta activa desde otro origen. No se bloquea
     —dos terminales de cocina con la misma cuenta es legítimo— pero se avisa
     para que quede EVIDENCIA.
     ⚠️ El valor guardado se normaliza al comparar: las filas anteriores a
     lib/ip.js traen el puerto y darían un falso positivo más cada una. */
  const anterior = sinPuerto(estado.last_ip)
  const concurrente = Boolean(
    ip && anterior && anterior !== ip &&
    minutosDesde(estado.last_seen_at) < CONCURRENCIA_MIN
  )

  const payload = limpio(sesion)
  payload.token_version = estado.token_version || 0
  /* 🚨 El ROL también se relee. Cambiar el rol de una cuenta (p. ej. de scanner a
     cocina) no sube token_version, y un kiosco renueva indefinidamente y nunca
     vuelve a iniciar sesión: con el rol del token, el cambio no le llegaría
     jamás. Mismo criterio que el tipo de unidad: lo que da forma a la navegación
     se relee en cada renovación. Un estado sin rol (fila anterior) conserva el
     del token. */
  if (estado.role) payload.role = estado.role

  /* 🚨 Y la EMPRESA también. PUT /users/:id puede cambiar `client_id` sin subir
     token_version, y la renovación copiaba el de la sesión: una cuenta pasada de la
     empresa A a la B conservaba el alcance de A mientras siguiera usando la app.
     Excepciones: super_admin (no tiene empresa propia: la del token es la que eligió)
     y las cuentas de empresas asignadas (se revalidan contra user_clients abajo).
     Un estado sin client_id (fila o doble anteriores) conserva el del token. */
  if (payload.role !== 'super_admin' && !tieneEmpresasAsignadas(payload.role)
      && estado.client_id != null && Number(estado.client_id) !== Number(payload.client_id))
    payload.client_id = estado.client_id

  /* Empresas asignadas: la del token se revalida contra user_clients. Si ya no
     le pertenece (se la quitaron o la dieron de baja) pasa a su primera vigente;
     sin ninguna, la sesión muere. Es el punto donde una asignación retirada
     surte efecto: ≤5 min de uso activo, como cualquier otra revocación. */
  if (tieneEmpresasAsignadas(payload.role)) {
    const vigente = payload.client_id && await repo.estaAsignada(sesion.id, payload.client_id)
    if (!vigente) {
      const [primera] = await repo.empresasAsignadas(sesion.id)
      if (!primera) throw httpError(401, 'Ya no tienes empresas asignadas — vuelve a iniciar sesión')
      payload.client_id   = primera.id
      payload.client_name = primera.name
      payload.client_type = primera.type
    }
  }

  if (payload.client_id) {
    try {
      const c = await repo.getClientFlags(payload.client_id)
      if (c) {
        // 🚨 `type` da forma a TODA la navegación (canSee). Un kiosco renueva
        // indefinidamente: sin releerlo, cambiar el tipo de unidad no llega nunca.
        if (c.type) payload.client_type = c.type
        if (c.name) payload.client_name = c.name
        payload.manages_diets = c.manages_diets ? 1 : 0
        payload.uses_census   = c.uses_census ? 1 : 0
        payload.report_brand  = c.report_brand || 'operador'
      }
    } catch { /* se conservan los valores del token */ }
  }

  await repo.marcarActividad(sesion.id, ip).catch(() => {})
  return { payload, concurrente, ipAnterior: estado.last_ip }
}

// Quita lo que pone jwt.sign; si viajaran, el token nuevo heredaría la caducidad.
const limpio = (s) => {
  const { iat, exp, ...resto } = s
  return resto
}

async function cambiarPassword(sesion, { current_password, new_password }) {
  if (!current_password || !new_password)
    throw httpError(400, 'Contraseña actual y nueva son requeridas')
  if (new_password.length < 8)
    throw httpError(400, 'La nueva contraseña debe tener al menos 8 caracteres')
  if (current_password === new_password)
    throw httpError(400, 'La nueva contraseña debe ser distinta de la actual')

  const user = await repo.getById(sesion.id)
  if (!user) throw httpError(404, 'Usuario no encontrado')
  if (!await bcrypt.compare(current_password, user.password))
    throw httpError(401, 'Contraseña actual incorrecta')

  // Sube token_version: cierra las demás sesiones abiertas.
  const nuevaVersion = (user.token_version || 0) + 1
  await repo.cambiarPassword(user.id, await bcrypt.hash(new_password, 10), nuevaVersion)
  return { ...limpio(sesion), token_version: nuevaVersion }
}

module.exports = {
  verificar, sesionDe, renovar, cambiarPassword, payloadDe, describirIntento,
  empresaInicial, cambiarEmpresa,
  MAX_INTENTOS, BLOQUEO_MIN, CONCURRENCIA_MIN, PASSWORD_VIEJA_DIAS,
}
