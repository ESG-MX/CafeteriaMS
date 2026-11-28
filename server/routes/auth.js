// ─────────────────────────────────────────────────────────────────────────
// ROUTE de autenticación — capa HTTP delgada.
// Las reglas (bloqueo, revocación, concurrencia) viven en
// services/auth.service.js y el SQL en repositories/users.repo.js.
// ─────────────────────────────────────────────────────────────────────────
const express  = require('express')
const router   = express.Router()
const { responderError, mensajeSeguro } = require('../lib/errorSeguro')
const jwt      = require('jsonwebtoken')
const db       = require('../db')
const { SECRET, auth, authRenovacion } = require('../middleware/auth')
const { logAudit } = require('../lib/audit')
const { esKiosco, tieneEmpresasAsignadas } = require('../lib/permissions')
const service  = require('../services/auth.service')
const mfa      = require('../services/mfa.service')
const sso      = require('../services/sso.service')

// Vida del token = 30 min, con sesión deslizante: mientras el usuario esté
// activo el front renueva (POST /renew). Ver AuthContext.jsx.
const TOKEN_TTL = '30m'
const signToken = payload => jwt.sign(payload, SECRET, { expiresIn: TOKEN_TTL })

const fail = (res, e) => responderError(res, e)
const { ipDe, sinPuerto } = require('../lib/ip')

// POST /api/auth/login — login "usuario primero": la empresa sale de la cuenta.
// Solo super_admin elige una; si no la manda, se responde { need_company: true }.
router.post('/login', async (req, res) => {
  const { username, password, client_id, otp } = req.body
  try {
    const user = await service.verificar(username, password, ipDe(req))

    /* Lo que falta se pide TODO junto, no en pasos sucesivos: super_admin con
       segundo factor daría tres viajes —y tres veces la contraseña— si se
       preguntara de uno en uno. */
    const faltaEmpresa = user.role === 'super_admin' && !client_id
    const faltaOtp     = Boolean(user.mfa_enabled) && !otp
    if (faltaEmpresa || faltaOtp)
      return res.json({ need_company: faltaEmpresa || undefined, need_otp: faltaOtp || undefined })

    // 🚨 El segundo factor se verifica DESPUÉS de la contraseña y antes de
    // firmar nada: un código correcto no debe servir sin credenciales válidas.
    let viaMfa = null
    if (user.mfa_enabled) viaMfa = (await mfa.verificarSegundoFactor(user, otp)).via

    let client = null
    if (user.role === 'super_admin') {
      client = await db.getAsync(`SELECT * FROM ${db.CLIENTS_TABLE} WHERE id=? AND active=1`, [client_id])
    } else if (tieneEmpresasAsignadas(user.role)) {
      // No elige: entra a su primera empresa y cambia desde la barra superior.
      client = await service.empresaInicial(user.id)
    }

    const payload = service.sesionDe(user, client)
    if (viaMfa === 'respaldo') logAudit(req, {
      action: 'auth.mfa_recovery', entity_type: 'user', entity_id: user.id,
      client_id: payload.client_id,
      summary: `${user.username} entró con un CÓDIGO DE RESPALDO (perdió el segundo factor)`,
      actor: payload,
    })
    logAudit(req, { action: 'auth.login', entity_type: 'user', entity_id: user.id, client_id: payload.client_id, summary: `Inició sesión: ${user.username}`, actor: payload })
    res.json({ ...payload, token: signToken(payload) })
  } catch (e) {
    const ip    = ipDe(req)
    const quien = service.describirIntento(username, Boolean(e.usuario))
    // Solo se propaga el username al actor si la cuenta existe (misma razón).
    const actor = { id: e.usuario?.id, username: e.usuario?.username, role: e.usuario?.role, client_id: e.usuario?.client_id }

    // El bloqueo por intentos fallidos SÍ se audita: es una señal de ataque o
    // de una cuenta compartida cuya contraseña ya no coincide.
    if (e.bloqueado) {
      const resumen = `Cuenta ${quien} bloqueada ${service.BLOQUEO_MIN} min tras ${service.MAX_INTENTOS} intentos fallidos`
      logAudit(req, {
        action: 'auth.lockout', entity_type: 'user', entity_id: e.usuario?.id || null,
        client_id: e.usuario?.client_id || null, summary: resumen, actor,
      })
      console.warn(`🔒 ${resumen} · IP ${ip}`)
    }

    /* Cada intento fallido, no solo el bloqueo. El bloqueo salta a los 5 fallos
       sobre UNA cuenta, así que el rociado de contraseñas —uno o dos intentos
       sobre muchas— y los bots que prueban usuarios inexistentes eran
       invisibles. El limitador por IP (10 / 15 min) acota el volumen.
       Va también a CONSOLA para verlo en vivo en la secuencia de registro. */
    else if (e.status === 401 || e.status === 423) {
      const resumen = e.status === 423
        ? `Intento sobre la cuenta bloqueada ${quien}`
        : `Intento fallido para ${quien}${e.usuario ? ' (contraseña incorrecta)' : ''}`
      logAudit(req, {
        action: 'auth.login_failed', entity_type: 'user', entity_id: e.usuario?.id || null,
        client_id: e.usuario?.client_id || null, summary: resumen, actor,
      })
      console.warn(`⚠️  ${resumen} · IP ${ip}`)
    }
    fail(res, e)
  }
})

// POST /api/auth/logout — solo audita: el JWT es stateless.
router.post('/logout', auth, (req, res) => {
  logAudit(req, { action: 'auth.logout', entity_type: 'user', entity_id: req.user.id, client_id: req.user.client_id || null, summary: `Cerró sesión: ${req.user.username}` })
  res.json({ ok: true })
})

// POST /renew — sesión deslizante: re-firma por otros 30 min. Revalida al
// usuario y relee las banderas de la unidad (surten efecto sin re-login).
router.post('/renew', authRenovacion, async (req, res) => {
  const ip = ipDe(req)
  const vencidoMin = req.renovacionVencida
  try {
    const { payload, concurrente, ipAnterior } =
      await service.renovar(req.user, ip, { vencido: Boolean(vencidoMin) })

    /* Un kiosco renovando con el pase vencido = estuvo sin enlace ese tiempo.
       Es el único registro que queda de cuánto duró el corte. */
    if (vencidoMin) logAudit(req, {
      action: 'auth.renew_expirado', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: `La terminal "${req.user.username}" recuperó el enlace tras ${vencidoMin} min sin renovar`,
      actor: payload,
    })
    if (concurrente) logAudit(req, {
      action: 'auth.concurrent_session', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: `La cuenta "${req.user.username}" se está usando desde dos orígenes (${sinPuerto(ipAnterior)} y ${ip})`,
    })
    // Se devuelve el payload completo, no solo el token: si no, `canSee` del
    // front seguiría leyendo las banderas viejas.
    res.json({ ...payload, token: signToken(payload) })
  } catch (e) { fail(res, e) }
})

// POST /switch-client — una cuenta de empresas asignadas pasa a OTRA de las suyas.
// El servicio valida contra user_clients; el body solo propone.
router.post('/switch-client', auth, async (req, res) => {
  try {
    const payload = await service.cambiarEmpresa(req.user, req.body?.client_id)
    logAudit(req, {
      action: 'auth.switch_client', entity_type: 'user', entity_id: req.user.id,
      client_id: payload.client_id,
      summary: `${req.user.username} cambió de empresa: ${req.user.client_name || '—'} → ${payload.client_name}`,
      actor: payload,
    })
    res.json({ ...payload, token: signToken(payload) })
  } catch (e) { fail(res, e) }
})

// PUT /api/auth/change-password — cada usuario cambia la suya.
// Los kioscos (scanner, cocina) y el adc son cuentas de terminal: las gestiona el
// administrador. Los kioscos salen de shared/permissions.json (`tipo`), no de una
// lista de nombres: un rol de terminal nuevo no puede quedarse fuera por olvido.
const sinCambioPropio = (role) => esKiosco(role) || role === 'adc'
router.put('/change-password', auth, async (req, res) => {
  if (sinCambioPropio(req.user.role))
    return res.status(403).json({ error: 'Este usuario no puede cambiar su contraseña. Solicítalo a un administrador.' })
  try {
    const payload = await service.cambiarPassword(req.user, req.body)
    logAudit(req, {
      action: 'auth.password_change', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: 'Cambió su contraseña (se cerraron las demás sesiones)',
    })
    // Token nuevo: si no, la sesión de quien acaba de cambiarla también caería.
    res.json({ ok: true, token: signToken(payload) })
  } catch (e) { fail(res, e) }
})

/* ── SSO con Microsoft Entra ID ───────────────────────────────────────────
   Solo para cuentas del tenant (`esDelOperador`). El valor real no es el segundo
   factor —que lo pone Entra— sino la BAJA AUTOMÁTICA: desactivar la cuenta de
   M365 corta CafeteriaMS en ≤5 min por la revocación que ya existe.              */

// El login solo ofrece la opción si las tres variables están puestas.
router.get('/sso/config', (req, res) => res.json({ enabled: sso.configurado() }))

router.get('/sso/start', (req, res) => {
  try { res.redirect(sso.iniciar(req)) } catch (e) { fail(res, e) }
})

/* Microsoft regresa aquí. Se contesta con un REDIRECT que lleva un ticket de
   60 s en el FRAGMENTO (#): el fragmento no viaja al servidor, así que no queda
   en ningún log ni el token de sesión aparece en el historial. */
router.get('/sso/callback', async (req, res) => {
  const alLogin = (msg) => res.redirect(`/#sso_error=${encodeURIComponent(msg)}`)
  if (req.query.error) return alLogin(req.query.error_description || req.query.error)
  try {
    res.redirect(`/#sso_ticket=${await sso.resolverCallback(req, req.query)}`)
  } catch (e) { alLogin(mensajeSeguro(e, 'No se pudo iniciar sesión con Microsoft')) }
})

// Canje por la sesión. Devuelve el payload completo, igual que /login.
router.post('/sso/exchange', async (req, res) => {
  try {
    const r = await sso.canjearTicket(req.body, ipDe(req))
    // El ticket se devuelve para el 2º canje, cuando super_admin elija empresa.
    if (r.need_company) return res.json({ need_company: true, ticket: req.body.ticket })

    logAudit(req, {
      action: 'auth.login', entity_type: 'user', entity_id: r.user.id, client_id: r.payload.client_id,
      summary: `Inició sesión con Microsoft: ${r.user.username}`, actor: r.payload,
    })
    res.json({ ...r.payload, token: signToken(r.payload) })
  } catch (e) { fail(res, e) }
})

/* ── Segundo factor (TOTP) ────────────────────────────────────────────────
   Todo sobre la PROPIA cuenta: `req.user`. El reinicio para quien perdió el
   teléfono lo hace un admin desde /users/:id/mfa/reset.                    */

router.get('/mfa', auth, async (req, res) => {
  try { res.json(await mfa.estado(req.user.id)) } catch (e) { fail(res, e) }
})

// Paso 1: genera secreto y QR. NO activa nada todavía.
router.post('/mfa/enroll', auth, async (req, res) => {
  try {
    const u = await db.getAsync('SELECT * FROM users WHERE id=?', [req.user.id])
    res.json(await mfa.iniciarEnrolamiento(u))
  } catch (e) { fail(res, e) }
})

// Paso 2: el código correcto es lo que lo activa.
router.post('/mfa/confirm', auth, async (req, res) => {
  try {
    const { codigos } = await mfa.confirmarEnrolamiento(req.user, req.body.codigo)
    logAudit(req, {
      action: 'auth.mfa_enable', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: `Activó el segundo factor en su cuenta "${req.user.username}"`,
    })
    // Los códigos viajan UNA sola vez: después solo existen hasheados.
    res.json({ ok: true, codigos })
  } catch (e) { fail(res, e) }
})

router.post('/mfa/disable', auth, async (req, res) => {
  try {
    await mfa.desactivar(req.user, req.body.password)
    logAudit(req, {
      action: 'auth.mfa_disable', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: `Desactivó el segundo factor de su cuenta "${req.user.username}"`,
    })
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// Repone los 8 códigos (invalida los anteriores). Para cuando quedan pocos.
router.post('/mfa/recovery-codes', auth, async (req, res) => {
  try {
    const codigos = await mfa.reponerCodigos(req.user, req.body.password)
    logAudit(req, {
      action: 'auth.mfa_codes', entity_type: 'user', entity_id: req.user.id,
      client_id: req.user.client_id || null,
      summary: 'Generó códigos de respaldo nuevos (los anteriores dejaron de servir)',
    })
    res.json({ codigos })
  } catch (e) { fail(res, e) }
})

module.exports = router
