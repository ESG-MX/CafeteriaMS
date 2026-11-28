// ─────────────────────────────────────────────────────────────────────────
// TOTP (RFC 6238) — segundo factor por app autenticadora.
//
// Sin dependencias: es HMAC-SHA1 (de `crypto`) más aritmética, y el RFC publica
// vectores de prueba oficiales, así que la implementación se VERIFICA en vez de
// confiarse. Ver totp.test.js. El proyecto ya carga con multer sin mantenimiento
// y no puede correr `npm audit fix`; una dependencia menos es una menos.
// ─────────────────────────────────────────────────────────────────────────
const crypto = require('crypto')

const PASO    = 30   // segundos de vida de cada código (RFC 6238)
const DIGITOS = 6
// ±1 paso tolera el desfase de reloj del teléfono sin ampliar de más la ventana.
const VENTANA = 1

// RFC 4648. Es el alfabeto que esperan Google/Microsoft Authenticator.
const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function aBase32(buf) {
  let bits = 0, valor = 0, salida = ''
  for (const byte of buf) {
    valor = (valor << 8) | byte
    bits += 8
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) salida += ALFABETO[(valor << (5 - bits)) & 31]
  while (salida.length % 8) salida += '='
  return salida
}

function deBase32(txt) {
  let bits = 0, valor = 0
  const out = []
  // Se tolera espacios y minúsculas: la gente teclea el secreto a mano cuando
  // no puede escanear el QR.
  for (const c of String(txt).toUpperCase().replace(/[\s-]/g, '').replace(/=+$/, '')) {
    const i = ALFABETO.indexOf(c)
    if (i === -1) throw Object.assign(new Error('Secreto inválido'), { status: 400 })
    valor = (valor << 5) | i
    bits += 5
    if (bits >= 8) {
      out.push((valor >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

// 20 bytes = 160 bits, el tamaño que recomienda el RFC para HMAC-SHA1.
const generarSecreto = () => aBase32(crypto.randomBytes(20))

/** Código de un paso concreto. `digitos` es parámetro solo para los vectores
 *  del RFC, que están publicados a 8 dígitos. */
function codigoEn(secreto, paso, digitos = DIGITOS) {
  const buf = Buffer.alloc(8)
  buf.writeUInt32BE(Math.floor(paso / 2 ** 32), 0)
  buf.writeUInt32BE(paso >>> 0, 4)                 // ToUint32 = los 32 bits bajos

  const h = crypto.createHmac('sha1', deBase32(secreto)).update(buf).digest()
  // Truncamiento dinámico (RFC 4226 §5.4)
  const off = h[h.length - 1] & 0x0f
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3]
  return String(bin % 10 ** digitos).padStart(digitos, '0')
}

const igualSeguro = (a, b) =>
  a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))

/**
 * Verifica un código. Devuelve `{ ok, paso }` — `paso` se GUARDA para que el
 * mismo código no se pueda reusar dentro de su ventana de vida.
 *
 * 🚨 `ultimoPaso` es la protección contra repetición: sin ella, un código visto
 * por encima del hombro sirve durante 30-90 s.
 */
function verificar(secreto, codigo, { ahora = Date.now(), ultimoPaso = null } = {}) {
  const c = String(codigo ?? '').replace(/\s/g, '')
  if (!new RegExp(`^\\d{${DIGITOS}}$`).test(c)) return { ok: false }

  const actual = Math.floor(ahora / 1000 / PASO)
  for (let d = -VENTANA; d <= VENTANA; d++) {
    const paso = actual + d
    if (ultimoPaso != null && paso <= ultimoPaso) continue   // ya se usó
    if (igualSeguro(codigoEn(secreto, paso), c)) return { ok: true, paso }
  }
  return { ok: false }
}

/** URI que codifica el QR. `cuenta` es lo que la app muestra en la lista. */
const uriOtpauth = ({ secreto, cuenta, emisor = 'CafeteriaMS' }) =>
  `otpauth://totp/${encodeURIComponent(emisor)}:${encodeURIComponent(cuenta)}` +
  `?secret=${secreto.replace(/=+$/, '')}` +
  `&issuer=${encodeURIComponent(emisor)}&algorithm=SHA1&digits=${DIGITOS}&period=${PASO}`

module.exports = {
  generarSecreto, verificar, uriOtpauth, codigoEn,
  aBase32, deBase32, PASO, DIGITOS, VENTANA,
}
