// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de SSO — reglas de quién entra por Microsoft y cómo se aterriza
// la sesión. El protocolo (OIDC) vive en lib/sso.js; aquí las decisiones.
// ─────────────────────────────────────────────────────────────────────────
const jwt   = require('jsonwebtoken')
const { SECRET } = require('../middleware/auth')
const sso   = require('../lib/sso')
const repo  = require('../repositories/users.repo')
const db    = require('../db')
const { esDelOperador, tieneEmpresasAsignadas } = require('../lib/permissions')
const auth  = require('./auth.service')

const STATE_TTL  = '10m'   // lo que puede tardar alguien en autenticarse
const TICKET_TTL = '60s'   // solo cruza del redirect al canje

const httpError = (status, message) => Object.assign(new Error(message), { status })

/** URL a la que se manda al navegador. El `state` es un JWT nuestro: se valida
 *  a la vuelta sin almacenar nada. */
function iniciar(req) {
  if (!sso.configurado()) throw httpError(503, 'El inicio de sesión con Microsoft no está configurado')
  const nonce = sso.nuevoNonce()
  const state = jwt.sign({ nonce, uso: 'sso' }, SECRET, { expiresIn: STATE_TTL })
  return sso.urlAutorizacion(req, { state, nonce })
}

/** Vuelta de Microsoft: valida, casa la identidad y devuelve un ticket corto. */
async function resolverCallback(req, { code, state }) {
  /* 🔒 El `state` debe ser el que EMITIÓ iniciar(): con `uso:'sso'` y con nonce. Antes
     cualquier JWT firmado con la misma llave servía (una sesión, un ticket): sin
     nonce, la comprobación del id_token se saltaba. */
  let nonce
  try {
    const t = jwt.verify(state, SECRET, { algorithms: ['HS256'] })
    if (t.uso !== 'sso' || typeof t.nonce !== 'string' || !t.nonce) throw new Error()
    nonce = t.nonce
  } catch { throw httpError(400, 'La solicitud expiró o fue alterada. Intenta de nuevo.') }

  const { correo } = sso.leerIdToken(await sso.canjearCodigo(req, code), { nonce })

  /* 🚨 No se crea la cuenta sola: si bastara con existir en el tenant,
     cualquier empleado del operador entraría a CafeteriaMS. El alta la hace un admin. */
  const user = await repo.findActivoByEmail(correo)
  if (!user) throw httpError(401, `No hay una cuenta de CafeteriaMS para ${correo}. Pídesela a un administrador.`)
  if (!esDelOperador(user.role)) throw httpError(403, 'Esta cuenta no inicia sesión con Microsoft.')

  return jwt.sign({ uid: user.id, uso: 'sso_ticket' }, SECRET, { expiresIn: TICKET_TTL })
}

/** Canjea el ticket por la sesión. super_admin elige empresa, igual que en /login. */
async function canjearTicket({ ticket, client_id }, ip) {
  let uid
  try {
    const t = jwt.verify(ticket, SECRET)
    // El `uso` impide presentar aquí un token de sesión o un state.
    if (t.uso !== 'sso_ticket') throw new Error()
    uid = t.uid
  } catch { throw httpError(401, 'El acceso expiró. Vuelve a iniciar sesión.') }

  const user = await repo.getById(uid)
  if (!user || user.active === 0) throw httpError(401, 'Tu cuenta ya no está activa')

  if (user.role === 'super_admin' && !client_id) return { need_company: true }

  let client = null
  if (user.role === 'super_admin')
    client = await db.getAsync(`SELECT * FROM ${db.CLIENTS_TABLE} WHERE id=? AND active=1`, [client_id])
  else if (tieneEmpresasAsignadas(user.role))
    client = await auth.empresaInicial(user.id)   // no elige: entra a su primera empresa

  await repo.marcarLogin(user.id, ip).catch(() => {})
  return { payload: auth.sesionDe(user, client), user }
}

module.exports = { iniciar, resolverCallback, canjearTicket, configurado: sso.configurado }
