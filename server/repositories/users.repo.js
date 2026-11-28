// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de usuarios y sesión — única capa que habla SQL de este dominio.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Login: trae al usuario con los datos de su empresa. Incluye inactivos a
// propósito — el servicio decide el mensaje; filtrar aquí los volvería
// indistinguibles de "no existe".
const findByUsername = (username) =>
  db.getAsync(
    `SELECT u.*, c.name AS client_name, c.type AS client_type,
            c.manages_diets, c.uses_census, c.report_brand
       FROM users u LEFT JOIN ${db.CLIENTS_TABLE} c ON u.client_id = c.id
      WHERE u.username = ?`, [username])

const getById = (id) => db.getAsync('SELECT * FROM users WHERE id=?', [id])

// Lo mínimo para revalidar una sesión (se llama en cada renovación).
const getSessionState = (id) =>
  db.getAsync('SELECT active, role, client_id, token_version, last_ip, last_seen_at FROM users WHERE id=?', [id])

// `type` va aquí porque canSee lo usa para TODA la navegación: un kiosco renueva
// indefinidamente y sin releerlo se quedaría con el tipo viejo para siempre.
const getClientFlags = (clientId) =>
  db.getAsync(
    `SELECT name, type, manages_diets, uses_census, report_brand
       FROM ${db.CLIENTS_TABLE} WHERE id=?`,
    [clientId])

// ── Empresas asignadas (rol super_consulta, tabla user_clients) ──
// Solo ACTIVAS: una empresa dada de baja deja de poder elegirse sin tocar la
// asignación. Las columnas de GET /clients (buscador de empresa) más `week_mode`,
// que Reportes necesita para partir las semanas del mes de la empresa elegida.
const empresasAsignadas = (userId) =>
  db.allAsync(
    `SELECT c.id, c.name, c.active, c.type, c.code, c.group_name, c.state, c.week_mode
       FROM user_clients uc JOIN ${db.CLIENTS_TABLE} c ON c.id = uc.client_id
      WHERE uc.user_id = ? AND c.active = 1
      ORDER BY c.name`, [userId])

const estaAsignada = (userId, clientId) =>
  db.getAsync(
    `SELECT 1 AS ok FROM user_clients uc JOIN ${db.CLIENTS_TABLE} c ON c.id = uc.client_id
      WHERE uc.user_id = ? AND uc.client_id = ? AND c.active = 1`, [userId, clientId])
    .then(Boolean)

const getClientActivo = (clientId) =>
  db.getAsync(`SELECT * FROM ${db.CLIENTS_TABLE} WHERE id=? AND active=1`, [clientId])

// Todas las parejas (incluye empresas inactivas): es lo que edita Usuarios.
const asignacionesDe = () =>
  db.allAsync('SELECT user_id, client_id FROM user_clients')

/* Reemplaza el conjunto completo. Un solo INSERT con todas las filas: así no se
   queda a medias entre muchos viajes. Sin transacción en esta capa, el peor caso
   es que falle el INSERT tras borrar: queda SIN empresas y no puede entrar
   (falla cerrado), nunca con empresas de más. */
async function asignarEmpresas(userId, clientIds) {
  await db.runAsync('DELETE FROM user_clients WHERE user_id = ?', [userId])
  if (!clientIds.length) return
  const values = clientIds.map(() => '(?, ?)').join(', ')
  await db.runAsync(
    `INSERT INTO user_clients (user_id, client_id) VALUES ${values}`,
    clientIds.flatMap(id => [userId, id]))
}

// ── Intentos fallidos y bloqueo ──
const registrarFallo = (id, bloquearHasta) =>
  db.runAsync(
    `UPDATE users SET failed_attempts = failed_attempts + 1,
                      locked_until = ?
      WHERE id = ?`, [bloquearHasta, id])

const limpiarFallos = (id) =>
  db.runAsync('UPDATE users SET failed_attempts = 0, locked_until = NULL WHERE id = ?', [id])

// ── Huella de sesión ──
const marcarLogin = (id, ip) =>
  db.runAsync(
    `UPDATE users SET last_login_at = GETDATE(), last_seen_at = GETDATE(), last_ip = ?
      WHERE id = ?`, [ip, id])

const marcarActividad = (id, ip) =>
  db.runAsync('UPDATE users SET last_seen_at = GETDATE(), last_ip = ? WHERE id = ?', [ip, id])

// ── Contraseña ──
const cambiarPassword = (id, hash, nuevaVersion) =>
  db.runAsync(
    `UPDATE users SET password = ?, token_version = ?, password_changed_at = GETDATE()
      WHERE id = ?`, [hash, nuevaVersion, id])

// Casado del SSO: la identidad de Entra llega como correo.
const findActivoByEmail = (email) =>
  db.getAsync('SELECT * FROM users WHERE email=? AND active=1', [email])

/* Dueño actual de un correo, para avisar ANTES de chocar con UQ_users_email.
   El índice sigue siendo la garantía real; esto solo permite decir de quién es.
   Compara sin distinguir mayúsculas (la colación es CI) y el correo se guarda
   normalizado en minúsculas. */
const findByEmail = (email, exceptoId = 0) =>
  db.getAsync('SELECT id, username FROM users WHERE email = ? AND id <> ?', [email, exceptoId])

/* Cuántos administradores ACTIVOS hay aparte de `exceptoId`. Sostiene la única
   invariante del sistema de usuarios: nunca quedarse sin admin. Se cuenta por
   ROL —no por el username 'super_admin'— para que la cuenta genérica se pueda
   retirar una vez que existe una nominal. */
const contarAdmins = (exceptoId) =>
  db.getAsync(
    `SELECT COUNT(*) AS n FROM users
      WHERE role='super_admin' AND active=1 AND id <> ?`, [exceptoId])
    .then(r => r?.n ?? 0)

// ── MFA (TOTP) ──
// El secreto se guarda ANTES de activar: activar es un paso aparte, y solo
// ocurre cuando el usuario prueba que su app ya genera códigos válidos.
const guardarSecretoMfa = (id, secreto) =>
  db.runAsync('UPDATE users SET mfa_secret=?, mfa_enabled=0, mfa_last_step=NULL WHERE id=?', [secreto, id])

const activarMfa = (id) =>
  db.runAsync('UPDATE users SET mfa_enabled=1, mfa_enrolled_at=GETDATE() WHERE id=?', [id])

const apagarMfa = (id) =>
  db.runAsync(
    `UPDATE users SET mfa_secret=NULL, mfa_enabled=0, mfa_last_step=NULL, mfa_enrolled_at=NULL
      WHERE id=?`, [id])

// Marca el paso consumido: el mismo código no vuelve a servir.
const marcarPasoMfa = (id, paso) =>
  db.runAsync('UPDATE users SET mfa_last_step=? WHERE id=?', [paso, id])

// ── Códigos de respaldo ──
const borrarCodigos = (userId) =>
  db.runAsync('DELETE FROM user_recovery_codes WHERE user_id=?', [userId])

const guardarCodigo = (userId, hash) =>
  db.runAsync('INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (?, ?)', [userId, hash])

const codigosVigentes = (userId) =>
  db.allAsync('SELECT id, code_hash FROM user_recovery_codes WHERE user_id=? AND used_at IS NULL', [userId])

const usarCodigo = (id) =>
  db.runAsync('UPDATE user_recovery_codes SET used_at=GETDATE() WHERE id=?', [id])

const contarCodigos = (userId) =>
  db.getAsync(
    'SELECT COUNT(*) AS n FROM user_recovery_codes WHERE user_id=? AND used_at IS NULL', [userId])
    .then(r => r?.n ?? 0)

// Cierra todas las sesiones sin tocar la contraseña.
const cerrarSesiones = (id) =>
  db.runAsync('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [id])

/* Listado de administración. Trae la huella de acceso para responder de un
   vistazo "¿quién ya no entra?" y "¿qué contraseña lleva años sin cambiarse?" */
const list = (clientId) => {
  let q = `SELECT u.id, u.username, u.role, u.active, u.client_id,
                  u.full_name, u.email,
                  u.last_login_at, u.last_seen_at, u.password_changed_at,
                  u.locked_until, u.created_at,
                  c.name AS client_name
             FROM users u LEFT JOIN ${db.CLIENTS_TABLE} c ON u.client_id = c.id`
  const params = []
  if (clientId) { q += ' WHERE u.client_id = ?'; params.push(clientId) }
  q += ' ORDER BY u.role, u.username'
  return db.allAsync(q, params)
}

module.exports = {
  findByUsername, getById, getSessionState, getClientFlags,
  empresasAsignadas, estaAsignada, getClientActivo, asignacionesDe, asignarEmpresas,
  registrarFallo, limpiarFallos,
  marcarLogin, marcarActividad,
  cambiarPassword, cerrarSesiones, list, contarAdmins, findByEmail, findActivoByEmail,
  guardarSecretoMfa, activarMfa, apagarMfa, marcarPasoMfa,
  borrarCodigos, guardarCodigo, codigosVigentes, usarCodigo, contarCodigos,
}
