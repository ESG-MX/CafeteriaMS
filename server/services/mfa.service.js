// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de MFA (segundo factor por app autenticadora).
// No conoce req/res. El algoritmo vive en lib/totp.js; aquí están las REGLAS.
// Ver docs/PUESTA-EN-PRODUCCION.md § 1.3 y BACKLOG § 4.0.
// ─────────────────────────────────────────────────────────────────────────
const crypto  = require('crypto')
const bcrypt  = require('bcrypt')
const QRCode  = require('qrcode')
const totp    = require('../lib/totp')
const repo    = require('../repositories/users.repo')
const { esKiosco } = require('../lib/permissions')

const CODIGOS_RESPALDO = 8
const EMISOR = 'CafeteriaMS'

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* Sin ambigüedades tipográficas (0/O, 1/I/L): se leen de una pantalla o de un
   papel guardado en una caja fuerte, y se teclean a mano bajo presión. */
const ALFABETO_RESPALDO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

function generarCodigoRespaldo() {
  const bytes = crypto.randomBytes(10)
  let s = ''
  for (const b of bytes) s += ALFABETO_RESPALDO[b % ALFABETO_RESPALDO.length]
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

/**
 * Paso 1 del enrolamiento: genera el secreto y el QR.
 * 🚨 NO activa el MFA. Activar aquí dejaría fuera a quien cierre la pestaña
 * antes de escanear — el secreto quedaría exigido sin que ninguna app lo tenga.
 */
async function iniciarEnrolamiento(user) {
  if (esKiosco(user.role))
    throw httpError(400, 'Una terminal compartida no puede usar segundo factor: no hay a quién pertenezca.')
  if (user.mfa_enabled)
    throw httpError(409, 'Esta cuenta ya tiene segundo factor. Desactívalo antes de volver a enrolar.')

  const secreto = totp.generarSecreto()
  await repo.guardarSecretoMfa(user.id, secreto)

  const uri = totp.uriOtpauth({
    secreto,
    cuenta: user.email || user.username,
    emisor: EMISOR,
  })
  /* Data URI y no el SVG suelto: el cliente lo pinta con <img src>, sin
     dangerouslySetInnerHTML. Sigue siendo vectorial. */
  const svg = await QRCode.toString(uri, { type: 'svg', margin: 1, width: 220 })
  const qr = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`

  // El secreto viaja en claro para quien no pueda escanear y deba teclearlo.
  return { secreto, uri, qr }
}

/**
 * Paso 2: el usuario prueba que su app genera códigos válidos. Solo entonces
 * se activa, y se devuelven los códigos de respaldo UNA vez.
 */
async function confirmarEnrolamiento(user, codigo) {
  const fresco = await repo.getById(user.id)
  if (!fresco?.mfa_secret)
    throw httpError(409, 'No hay un enrolamiento en curso. Vuelve a empezar.')
  if (fresco.mfa_enabled)
    throw httpError(409, 'Esta cuenta ya tiene segundo factor activo.')

  const { ok, paso } = totp.verificar(fresco.mfa_secret, codigo)
  if (!ok) throw httpError(401, 'El código no coincide. Revisa la hora de tu teléfono y vuelve a intentar.')

  await repo.activarMfa(user.id)
  await repo.marcarPasoMfa(user.id, paso)
  const codigos = await regenerarCodigosRespaldo(user.id)
  return { codigos }
}

/** Genera y guarda hasheados los códigos de respaldo. Devuelve los planos. */
async function regenerarCodigosRespaldo(userId) {
  await repo.borrarCodigos(userId)
  const codigos = Array.from({ length: CODIGOS_RESPALDO }, generarCodigoRespaldo)
  for (const c of codigos) await repo.guardarCodigo(userId, await bcrypt.hash(c, 10))
  return codigos
}

/**
 * Verifica el segundo factor en el login. Acepta el código de la app o uno de
 * respaldo. Devuelve `{ via, restantes }` para que el route lo audite.
 */
async function verificarSegundoFactor(user, codigo) {
  if (!codigo) throw httpError(401, 'Falta el código de verificación')

  const { ok, paso } = totp.verificar(user.mfa_secret, codigo, { ultimoPaso: user.mfa_last_step })
  if (ok) {
    await repo.marcarPasoMfa(user.id, paso)
    return { via: 'app' }
  }

  /* Respaldo: se prueba DESPUÉS del TOTP para no gastar un código de un solo
     uso cuando la app habría funcionado. */
  const limpio = String(codigo).trim().toUpperCase()
  for (const fila of await repo.codigosVigentes(user.id)) {
    if (await bcrypt.compare(limpio, fila.code_hash)) {
      await repo.usarCodigo(fila.id)
      return { via: 'respaldo', restantes: await repo.contarCodigos(user.id) }
    }
  }

  throw httpError(401, 'Código de verificación incorrecto')
}

/** Repone los 8 códigos. Exige la contraseña: es lo único que separa a quien
 *  dejó la sesión abierta de quien se sentó en su lugar. */
async function reponerCodigos(user, password) {
  const fresco = await repo.getById(user.id)
  if (!fresco?.mfa_enabled) throw httpError(409, 'Esta cuenta no tiene segundo factor activo.')
  if (!password || !await bcrypt.compare(password, fresco.password))
    throw httpError(401, 'Contraseña incorrecta')
  return regenerarCodigosRespaldo(user.id)
}

/** Apaga el MFA. Quien lo hace en su propia cuenta debe probar su contraseña. */
async function desactivar(user, password) {
  const fresco = await repo.getById(user.id)
  if (!fresco?.mfa_enabled) throw httpError(409, 'Esta cuenta no tiene segundo factor activo.')
  if (!password || !await bcrypt.compare(password, fresco.password))
    throw httpError(401, 'Contraseña incorrecta')

  await repo.apagarMfa(user.id)
  await repo.borrarCodigos(user.id)
}

/** Reinicio por un ADMIN: para quien perdió el teléfono y los códigos. */
async function reiniciar(userId) {
  await repo.apagarMfa(userId)
  await repo.borrarCodigos(userId)
}

const estado = async (userId) => {
  const u = await repo.getById(userId)
  return {
    enabled: Boolean(u?.mfa_enabled),
    enrolled_at: u?.mfa_enrolled_at ?? null,
    codigos_restantes: u?.mfa_enabled ? await repo.contarCodigos(userId) : 0,
  }
}

module.exports = {
  iniciarEnrolamiento, confirmarEnrolamiento, verificarSegundoFactor,
  regenerarCodigosRespaldo, reponerCodigos, desactivar, reiniciar, estado,
  CODIGOS_RESPALDO, generarCodigoRespaldo,
}
