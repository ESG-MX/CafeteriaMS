// ─────────────────────────────────────────────────────────────────────────
// Folio y huella de un entregable.
//
// Un archivo que sale del servidor NO se puede volver inmodificable. Lo que
// esto consigue es que cualquier cambio —incluido borrar el pie— sea
// DEMOSTRABLE: la huella queda en la bitácora y el archivo alterado deja de
// coincidir. El original nunca fue el Excel, es la base de datos.
// ─────────────────────────────────────────────────────────────────────────
const crypto = require('crypto')

const HEX = '0123456789ABCDEF'

/** `CMS-20260809-3F5E9A` — legible, dictable por teléfono y ordenable por día. */
function nuevoFolio(fecha = new Date()) {
  const ymd = fecha.toISOString().slice(0, 10).replace(/-/g, '')
  let sufijo = ''
  for (const b of crypto.randomBytes(6)) sufijo += HEX[b % 16]
  return `CMS-${ymd}-${sufijo}`
}

/** SHA-256 de los bytes del archivo, en hexadecimal. */
const huellaDe = (buffer) =>
  crypto.createHash('sha256').update(Buffer.from(buffer)).digest('hex')

module.exports = { nuevoFolio, huellaDe }
