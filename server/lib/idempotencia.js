// ─────────────────────────────────────────────────────────────────────────
// CLAVE DE IDEMPOTENCIA — la misma definición para la venta de retail y el
// cobro de comedor.
//
// 🚨 La genera la TERMINAL y la repite si reintenta. Nace ahí a propósito: si
// la diera el servidor haría falta una ida y vuelta ANTES de cobrar, que es
// justo lo que no hay cuando la red falla.
//
// Estaba escrita en orders.service.js y el cobro necesitaba la misma regla.
// Dos copias del mismo normalizador acaban divergiendo, y aquí divergir
// significa que una de las dos deja de casar con su índice único.
// ─────────────────────────────────────────────────────────────────────────

/* Se acota a 64 y se limpia: entra en un índice único NVARCHAR(64).
   Cualquier cosa que no sea texto con contenido es "sin clave", no una clave
   vacía — dos cobros sin clave no deben verse como el mismo. */
const claveDe = (v) =>
  (typeof v === 'string' && v.trim()) ? v.trim().slice(0, 64) : null

module.exports = { claveDe }
