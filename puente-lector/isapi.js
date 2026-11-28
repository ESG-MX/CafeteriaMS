// ─────────────────────────────────────────────────────────────────────────
// El adaptador ISAPI: lo ÚNICO específico de Hikvision en todo el puente.
// Cambiar de fabricante es reemplazar este archivo.
//
// 🚨 Cada constante de aquí sale de una trampa MEDIDA contra el aparato, no de
// la documentación. Ver COBRO-FACIAL.md → Las trampas del contrato.
// ─────────────────────────────────────────────────────────────────────────
const { pedirConDigest } = require('./digest')

// 🚨 Tope duro del firmware: pedir más devuelve 30 igual, con "MORE"
const MAX_POR_PAGINA = 30

/* Páginas por llamada. Acota el ARRANQUE EN FRÍO: con el cursor en 0 el aparato
   tiene el día entero. Lo que no quepa se recoge en el siguiente sondeo. */
const MAX_PAGINAS = 5

// 🚨 `endSerialNo` no acepta 0 y `beginSerialNo` no se acepta solo: van los dos
const SERIAL_MAX = 2147483647

const iso = (d) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z')

/* Ventana GENEROSA a propósito: acotarla al día se rompe en la medianoche y con
   cualquier desfase del reloj del aparato. Lo viejo lo descarta el navegador. */
function ventana(ahora = Date.now()) {
  return { startTime: iso(ahora - 24 * 3600_000), endTime: iso(ahora + 3600_000) }
}

const urlDe = (disp, ruta) => `http://${disp.ip}:${disp.puerto || 80}${ruta}`

/* Una página de eventos desde `desde` (INCLUSIVO).
   ⛔ NO se filtra por tipo de evento: qué cuenta como cobro es configuración de
   la unidad y vive en CafeteriaMS, y el cursor del navegador tiene que ver TODOS los
   eventos o los de abajo se re-piden en cada vuelta para siempre. */
async function pagina(disp, { desde, posicion, ahora }) {
  const cuerpo = JSON.stringify({
    AcsEventCond: {
      searchID: 'cms-puente',
      searchResultPosition: posicion,
      maxResults: MAX_POR_PAGINA,
      major: 5,
      /* 🚨 OBLIGATORIO aunque no se quiera filtrar: sin este nodo el firmware
         responde `MessageParametersLack` y no devuelve NADA. `0` = todos. */
      minor: 0,
      beginSerialNo: desde,
      endSerialNo: SERIAL_MAX,
      ...ventana(ahora),
    },
  })

  const r = await pedirConDigest(
    urlDe(disp, '/ISAPI/AccessControl/AcsEvent?format=json'),
    { usuario: disp.usuario, clave: disp.clave, metodo: 'POST', cuerpo, tipo: 'application/json' })

  if (r.status === 401) throw Object.assign(new Error('Credenciales rechazadas por el lector'), { codigo: 'auth' })
  if (!r.ok) throw Object.assign(new Error(`El lector respondió ${r.status}`), { codigo: 'lector' })

  const json = await r.json()
  const info = json?.AcsEvent || {}
  return {
    eventos: info.InfoList || [],
    hayMas: String(info.responseStatusStrg || '').toUpperCase() === 'MORE',
    total: info.numOfMatches ?? 0,
  }
}

/* Todos los eventos desde `desde`, encadenando páginas hasta el tope. */
async function eventosDesde(disp, desde, ahora = Date.now()) {
  const todos = []
  let posicion = 0
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const { eventos, hayMas } = await pagina(disp, { desde, posicion, ahora })
    todos.push(...eventos)
    if (!hayMas || !eventos.length) break
    posicion += eventos.length
  }
  return todos
}

/* Cuánto difiere el reloj del lector del de ESTA máquina.
   `desfase_ms` = hora del lector − hora de la máquina (positivo = lector
   adelantado). El puente corre en la misma PC que el navegador, así que es
   también la diferencia contra el kiosco.

   🔑 El puente solo INFORMA: qué hacer con el número lo decide CafeteriaMS
   (client/src/utils/eventosLector.js). No toca el reloj del lector.
   ⚠️ `localTime` trae segundos, sin milisegundos: el error es de ±1 s, que no
   importa contra el margen de 30 s / 2 min que se compensa.
   Se usa el PUNTO MEDIO del viaje como hora de la máquina: la hora del lector
   corresponde a algún instante entre el envío y la respuesta. Un viaje largo
   (más de `VIAJE_MAX_MS`) da una muestra dudosa y se descarta.
   Devuelve null ante cualquier fallo: medir es opcional, cobrar no. */
const VIAJE_MAX_MS = 2000

async function horaDelLector(disp, ahora = Date.now) {
  try {
    const t0 = ahora()
    const r = await pedirConDigest(urlDe(disp, '/ISAPI/System/time'),
      { usuario: disp.usuario, clave: disp.clave, timeoutMs: 3000 })
    const t1 = ahora()
    if (!r.ok) return null
    const m = (await r.text()).match(/<localTime>([^<]+)<\/localTime>/)
    const lector = m ? Date.parse(m[1].trim()) : NaN
    const viaje = t1 - t0
    if (!Number.isFinite(lector) || viaje < 0 || viaje > VIAJE_MAX_MS) return null
    return { desfase_ms: Math.round(lector - (t0 + t1) / 2), viaje_ms: viaje }
  } catch {
    return null
  }
}

// ¿Responde y las credenciales sirven? Distingue "el puente no alcanza al
// lector" de "el puente no está corriendo": se revisan en máquinas distintas
async function estadoDispositivo(disp) {
  try {
    const r = await pedirConDigest(urlDe(disp, '/ISAPI/System/deviceInfo'),
      { usuario: disp.usuario, clave: disp.clave, timeoutMs: 4000 })
    if (r.status === 401) return { ok: false, motivo: 'auth' }
    if (!r.ok) return { ok: false, motivo: 'lector' }
    const xml = await r.text()
    return { ok: true, modelo: (xml.match(/<model>([^<]*)<\/model>/) || [])[1] || null }
  } catch {
    return { ok: false, motivo: 'inalcanzable' }
  }
}

module.exports = {
  eventosDesde, estadoDispositivo, horaDelLector,
  MAX_POR_PAGINA, MAX_PAGINAS, SERIAL_MAX, VIAJE_MAX_MS, ventana,
}
