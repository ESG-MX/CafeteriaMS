// ─────────────────────────────────────────────────────────────────────────
// CAPTURA SIN CONEXIÓN — el reloj del dispositivo, tratado con desconfianza.
//
// 🚨 DOS TIEMPOS, NO UNO. Cuando algo se captura sin enlace y sube después,
// `created_at` (GETDATE() al insertar) NO es cuándo ocurrió. Hay que guardar
// también el reloj del aparato y no confundirlos.
//
// Estaba resuelto solo en la recepción de charolas (`signed_at`); el cobro de
// comedor necesita exactamente lo mismo, y dos copias de esta regla acaban
// divergiendo. Aquí no hay estado ni SQL: se puede probar entero.
// ─────────────────────────────────────────────────────────────────────────

/* Un reloj de dispositivo puede venir con cualquier cosa. Todo lo que no sea
   una fecha real es "no hay dato", nunca una fecha inventada. */
const fechaValida = (v) => {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const d = new Date(v)
  return isNaN(d.getTime()) ? null : d
}

/* ¿El aparato y el servidor están muy separados? Informativo: sirve para
   marcar algo subido a destiempo, no para rechazarlo. */
const desfaseGrande = (v, minutos, ahora = Date.now()) => {
  const d = fechaValida(v)
  if (!d) return false
  return Math.abs(ahora - d.getTime()) / 60000 > minutos
}

/* 🚨 Ventana en la que un momento de captura es CREÍBLE, y es una regla de
   negocio, no una validación de formato:

   · Hacia ATRÁS acota cuánto puede retroceder una fila. Sin tope, una cola
     atorada tres semanas insertaría cobros dentro de un mes YA FACTURADO —
     cambiando por detrás un documento que el cliente ya firmó.
   · Hacia ADELANTE solo tolera el desfase normal de un reloj. Un aparato
     adelantado empujaría el cobro al día siguiente, donde el límite diario de
     esa persona todavía está intacto.

   Fuera de la ventana no se pierde el cobro: se descarta el MOMENTO y la fila
   cae en "ahora", que es el comportamiento de siempre. Perder un cobro es peor
   que fecharlo mal, y quien lo mire lo va a ver desfasado. */
const dentroDeVentana = (v, { atrasDias, adelanteMin }, ahora = Date.now()) => {
  const d = fechaValida(v)
  if (!d) return false
  const t = d.getTime()
  return t >= ahora - atrasDias * 86_400_000 && t <= ahora + adelanteMin * 60_000
}

// La fecha si es usable, `null` si no. Es lo que se guarda.
const momentoDeCaptura = (v, ventana, ahora = Date.now()) =>
  dentroDeVentana(v, ventana, ahora) ? fechaValida(v) : null

module.exports = { fechaValida, desfaseGrande, dentroDeVentana, momentoDeCaptura }
