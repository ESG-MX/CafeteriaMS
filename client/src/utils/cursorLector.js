/* Hasta dónde leyó el kiosco al LECTOR, guardado para sobrevivir a un F5.

   🔑 El problema (24/25-sep-2026, hallazgo B): el cursor vivía solo en memoria,
   así que recargar la pestaña releía los últimos 2 min del lector. Si la persona
   ya se había ido, los eventos que la espera de 60 s frenó mientras se retiraba
   se volvían a juzgar y salía "espera N s" en rojo SIN NADIE ENFRENTE. Con el
   cursor guardado, el F5 retoma donde se quedó: lo ya procesado no se relee.

   🚨 El riesgo que tiene persistirlo, y por eso esto no es un `setItem` suelto:
   el `serialNo` es un contador LOCAL del aparato y vuelve a empezar si se limpia
   el log o se reemplaza el equipo. Un cursor guardado en 1400 frente a un lector
   que ahora va en 12 pediría "desde 1400" para siempre: el lector no devuelve
   nada, NADIE COBRA y la pantalla no dice por qué. Tres guardas:
   1. **El ANCLA.** Se guarda el último evento visto (serial + hora del lector).
      Al restaurar, la primera petición es DESDE ESE EVENTO y tiene que volver
      idéntico. Si no vuelve —contador reiniciado, log limpio, otro aparato— lo
      guardado se descarta y se arranca en frío, como antes de esto.
   2. **Vigencia de 10 min** desde que el cursor avanzó por última vez.
   3. **Acotado a la unidad y al aparato** (ip:puerto).
   El peor caso de cualquier falla aquí es el comportamiento anterior (releer los
   últimos 2 min), nunca dejar de cobrar.

   ⚠️ En `sessionStorage`, no `localStorage`: sobrevive al F5 y muere al cerrar
   la pestaña. Un arranque de verdad (navegador nuevo, equipo reiniciado) sigue
   siendo en frío, y ese sí debe recuperar los últimos 2 min.

   ⛔ No toca la base ni lo que se sube: solo decide desde dónde se le piden
   eventos al puente. Ver COBRO-FACIAL.md → El aviso rojo sin nadie enfrente. */

import { MAX_ANTIGUEDAD_MS } from './eventosLector'

export const LLAVE_CURSOR = 'cms_cursor_lector'
export const VIGENCIA_CURSOR_MS = 10 * 60 * 1000

const almacenDefault = () => { try { return globalThis.sessionStorage } catch { return undefined } }

export const aparatoDe = (a) => (a?.ip ? `${a.ip}:${a.puerto || 80}` : null)

/* El evento de mayor serial de la tanda: el que el cursor deja atrás. */
export function anclaDe(eventos) {
  let ancla = null
  for (const e of eventos || []) {
    const serial = Number(e?.serialNo)
    if (Number.isInteger(serial) && (!ancla || serial > ancla.serial))
      ancla = { serial, time: e?.time ?? null }
  }
  return ancla
}

/* Guarda el cursor SOLO si el ancla es exactamente el evento anterior a él: es
   lo que la verificación va a pedir al restaurar. Falla en silencio. */
export function guardarCursor({ clientId, aparato, cursor, ancla } = {},
  storage = almacenDefault(), ahora = Date.now()) {
  const llave = aparatoDe(aparato)
  if (!storage || !clientId || !llave || !ancla?.time) return false
  if (!Number.isInteger(cursor) || ancla.serial !== cursor - 1) return false
  try {
    storage.setItem(LLAVE_CURSOR, JSON.stringify({
      client_id: String(clientId), aparato: llave, cursor, ancla, guardado_en: ahora,
    }))
    return true
  } catch { return false }
}

export function borrarCursor(storage = almacenDefault()) {
  try { storage?.removeItem(LLAVE_CURSOR) } catch { /* nada que borrar */ }
}

/* Lo guardado, si sirve para ESTA unidad y ESTE aparato y sigue vigente. */
export function leerCursor({ clientId, aparato } = {}, storage = almacenDefault(), ahora = Date.now()) {
  let g
  try { g = JSON.parse(storage?.getItem(LLAVE_CURSOR) || 'null') } catch { return null }
  if (!g || typeof g !== 'object') return null
  if (String(g.client_id) !== String(clientId ?? '')) return null
  if (!aparatoDe(aparato) || g.aparato !== aparatoDe(aparato)) return null
  const edad = ahora - Number(g.guardado_en)
  /* Una marca en el futuro no es "muy fresca": es un reloj que no cuadra. */
  if (!Number.isFinite(edad) || edad < 0 || edad > VIGENCIA_CURSOR_MS) return null
  if (!Number.isInteger(g.cursor) || g.cursor < 2) return null
  if (!g.ancla || g.ancla.serial !== g.cursor - 1 || !g.ancla.time) return null
  return { cursor: g.cursor, ancla: { serial: g.ancla.serial, time: g.ancla.time } }
}

/* La primera tanda tras restaurar se pidió DESDE el ancla. Si el ancla volvió
   idéntica (mismo serial y misma hora del lector), el contador no se reinició y
   el cursor sirve; el ancla se quita de la tanda porque ya se procesó antes del
   F5. Si no volvió, lo guardado no corresponde a lo que el lector tiene hoy. */
export function verificarCursor(eventos, guardado) {
  const lista = (eventos || []).filter(Boolean)
  const ancla = guardado?.ancla
  const volvio = Boolean(ancla) && lista.some(e =>
    Number(e.serialNo) === ancla.serial && (e.time ?? null) === ancla.time)
  if (!volvio) return { valido: false, eventos: [] }
  return { valido: true, eventos: lista.filter(e => Number(e.serialNo) >= guardado.cursor) }
}

/* ¿Este resultado debe poder reintentarse con un F5?
   🚨 Lo que abrió el cursor guardado (revisión del 25-sep-2026): antes, un cobro
   que terminaba en ERROR —500 de la central, sin red y sin copia local, o la
   sesión vencida (401 → Login)— se reintentaba solo con recargar o volver a
   entrar dentro de los 2 min, porque la relectura lo volvía a mandar. Con el
   cursor guardado ese evento ya contaba como revisado y se perdía la comida.
   Tras uno de estos, el hook borra lo guardado y deja de guardar durante
   PAUSA_TRAS_ERROR_MS: un F5 en ese lapso arranca en frío, como antes.
   ⛔ Un RECHAZO de negocio (límite, horario, inactivo) no: la central
   contestaría lo mismo. Un aprobado (incluido `duplicada`) tampoco. */
export const reintentable = (resultado) => resultado?.status === 'error'

/* Lo mismo que la relectura en frío: pasado esto, el evento fallido ya sería
   rancio (`MAX_ANTIGUEDAD_MS`) y nadie lo cobraría de todos modos. */
export const PAUSA_TRAS_ERROR_MS = MAX_ANTIGUEDAD_MS
