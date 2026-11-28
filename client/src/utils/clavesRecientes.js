/* ─────────────────────────────────────────────────────────────────────────
   CLAVES QUE LA CENTRAL YA CONFIRMÓ — la memoria corta del kiosco.

   🚨 EL CASO QUE ESTO RESUELVE: un cobro que la central YA registró —en línea,
   o subido desde la cola— y en los 2 minutos siguientes se corta la red y
   alguien recarga la pestaña. El cursor del lector vivía solo en memoria, así
   que el arranque en frío relee esos 2 minutos y el mismo evento vuelve a entrar
   con la misma clave. (Desde el 25-sep sobrevive al F5 —utils/cursorLector.js—,
   pero la relectura sigue en el arranque de verdad.)
   🔑 Y desde entonces esto es además la FUENTE PRINCIPAL de la espera tras un
   F5: sembrarEnfriamiento lee de aquí quién cobró y a qué hora. Sin red nadie puede decir que ya se cobró: la copia local no
   sabe qué se cobró en línea y la cola solo conoce lo que tiene adentro. Se
   encolaba otra vez y se ANUNCIABA como cobro nuevo. La central lo descartaba
   al sincronizar (`duplicada: true`), así que no había doble cargo — pero el
   "N por enviar" mentía y, en una unidad con `print_ticket = 1`, se imprimía
   un segundo ticket. Reproducido el 23-sep-2026 (face:834).

   🔑 Guarda el RESULTADO que dio la central, no solo la clave: así el kiosco
   contesta sin red lo mismo que contestaría la central —el cobro original,
   con su hora—, igual que hace el servidor con `duplicada`.

   ⚠️ localStorage y no IndexedDB: son unas decenas de renglones que caducan
   solos. Falla suave: sin almacén se opera como antes, y el peor caso sigue
   siendo el de antes (la central descarta el repetido).
───────────────────────────────────────────────────────────────────────── */
import { MAX_ANTIGUEDAD_MS } from './eventosLector'

const CLAVE = 'cms_claves_confirmadas'

/* Cuánto se recuerda una clave confirmada.
   🚨 Tiene que CUBRIR la relectura del lector (MAX_ANTIGUEDAD_MS, 2 min): si
   caducara antes, el hueco reabre. El margen absorbe la diferencia entre el
   reloj del lector —que va a mano, ver COBRO-FACIAL.md— y el del kiosco. Hay
   prueba de cableado que lo fija. */
export const VIGENCIA_MS = 10 * 60 * 1000

// Tope por si un kiosco cobra cientos en la ventana: se quedan los más nuevos.
const MAXIMO = 300

const almacen = (s) => s ?? (typeof localStorage !== 'undefined' ? localStorage : null)

function leerTodo(storage) {
  try {
    const v = almacen(storage)?.getItem(CLAVE)
    const lista = v ? JSON.parse(v) : []
    return Array.isArray(lista) ? lista : []
  } catch { return [] }
}

const vigentes = (lista, ahora) => lista.filter(e => ahora - e.en >= 0 && ahora - e.en < VIGENCIA_MS)

/* Lo que se muestra en pantalla si la clave vuelve a entrar. Campo por campo:
   la respuesta de la central trae más cosas y aquí no hacen falta. */
const loQueSeMuestra = (r = {}) => ({
  employee_name: r.employee_name, employee_number: r.employee_number,
  service_name: r.service_name, price: r.price, timestamp: r.timestamp,
})

/* `origen` (opcional): A QUIÉN y CUÁNDO según el lector —{ identificador,
   metodo, ocurrido_en }—. No cambia `buscar`: sirve para reconstruir la espera
   por persona tras un reinicio (cicloDeCobro.js → sembrarEnfriamiento). */
export function recordar(clientId, clave, resultado, storage, ahora = Date.now(), origen = {}) {
  if (!clave || !clientId) return false
  try {
    const lista = vigentes(leerTodo(storage), ahora)
      .filter(e => !(e.clave === clave && Number(e.client_id) === Number(clientId)))
    lista.push({
      client_id: Number(clientId), clave, en: ahora, resultado: loQueSeMuestra(resultado),
      identificador: origen?.identificador ?? null,
      metodo: origen?.metodo ?? null,
      ocurrido_en: origen?.ocurrido_en ?? null,
    })
    almacen(storage)?.setItem(CLAVE, JSON.stringify(lista.slice(-MAXIMO)))
    return true
  } catch { return false }
}

/* 🚨 ACOTADO A LA UNIDAD, como la copia: `super_admin` cambia de empresa en el
   Scanner, y el consecutivo del lector de otra unidad puede coincidir. */
export function buscar(clientId, clave, storage, ahora = Date.now()) {
  if (!clave || !clientId) return null
  return vigentes(leerTodo(storage), ahora)
    .find(e => e.clave === clave && Number(e.client_id) === Number(clientId)) || null
}

/* Lo vigente de ESTA unidad, para reconstruir la espera al arrancar. */
export function listarDeUnidad(clientId, storage, ahora = Date.now()) {
  if (!clientId) return []
  return vigentes(leerTodo(storage), ahora)
    .filter(e => Number(e.client_id) === Number(clientId))
}
