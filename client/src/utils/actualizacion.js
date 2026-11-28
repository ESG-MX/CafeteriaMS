/* ─────────────────────────────────────────────────────────────────────────
   ACTUALIZACIÓN DE LA APP CACHEADA.

   🚨 El problema que resuelve: con service worker, un kiosco puede quedarse
   clavado en un bundle viejo **sin que nadie se entere**, y corregirlo sería
   ir máquina por máquina — el mismo motivo por el que las URLs de los kioscos
   son intocables.

   Por eso la actualización es AUTOMÁTICA. Lo que no es automático es el
   MOMENTO: recargar a media captura tira el número que el cajero acaba de
   teclear. La pantalla avisa cuándo está en reposo y aquí se aplica.

   Tres reglas más (nov-2026):
     · Si la página YA tiene el código nuevo —recargó o abrió la app después del
       despliegue, porque la navegación va primero a la red— NO se avisa: sería un
       aviso falso. Se compara el sello del worker que espera con el de la página
       (`utils/versionSw.js`).
     · No se recarga mientras haya un proceso en curso (una carga de empleados,
       una descarga de Excel): `utils/procesosEnCurso.js`.
     · Además del temporizador de 30 min, se revisa al volver a la pestaña y al
       volver la conexión.

   Vive fuera de React a propósito: no hay estado que dibujar, y así cualquier
   pantalla puede decir "ahora sí" sin pasar props.
───────────────────────────────────────────────────────────────────────── */

import { marcarActualizacion } from './avisoActualizacion'
import { selloDelServidor, esMismaVersion, debeRevisar } from './versionSw'
import { hayProcesoEnCurso } from './procesosEnCurso'

// Sello del build, inyectado por vite.config.js
export const VERSION = typeof __BUILD__ === 'string' ? __BUILD__ : 'dev'

// Cada cuánto se pregunta si hay versión nueva. Un kiosco puede pasar días
// sin navegar, y sin esto no se enteraría nunca.
const REVISAR_MS = 30 * 60 * 1000

// Cada cuánto se vuelve a mirar si ya terminó lo que impedía recargar.
const ESPERA_PROCESO_MS = 1500

let registro = null
let ultimaRevision = 0
let recargando = false
// Hay un worker nuevo esperando el relevo.
let esperando = false
// ...y vale la pena AVISAR: la página todavía no trae el código nuevo.
let avisoVisible = false
// Si el relevo ocurre con la página ya al día, no hay nada que recargar.
let recargarAlRelevo = true
const oyentes = new Set()

/* ¿Hay una versión nueva QUE AVISAR? (Un worker en espera con el mismo sello
   que la página no cuenta: ver arriba.) */
export const hayVersionNueva = () => avisoVisible

/* Apareció un worker nuevo esperando. Decide si avisar o dejarlo en silencio. */
const avisar = async () => {
  esperando = true
  recargarAlRelevo = true
  const sello = await selloDelServidor()
  if (esMismaVersion(sello, VERSION)) {
    // La página ya es la nueva: el worker se activa en el próximo reposo, sin banner y sin recargar.
    recargarAlRelevo = false
    return
  }
  // Ante la duda (no se pudo leer el sello) se avisa.
  avisoVisible = true
  oyentes.forEach(fn => fn())
}

/* Se suscribe a "apareció una versión nueva". Devuelve la baja. */
export function alHaberVersion(fn) {
  oyentes.add(fn)
  if (avisoVisible) fn()
  return () => oyentes.delete(fn)
}

/* La pantalla declara que es buen momento. Si no hay nada esperando no hace
   nada, así que quien llama no tiene que preguntar primero.
   🚨 Con un proceso en curso tampoco hace nada, venga de donde venga la orden
   (cambio de pantalla, reposo del Scanner o el botón): la recarga lo abortaría. */
export function aplicarSiHay() {
  if (!esperando || !registro?.waiting) return false
  if (hayProcesoEnCurso()) return false
  esperando = false
  avisoVisible = false
  // El worker nuevo estaba esperando a propósito; aquí se le da el relevo.
  registro.waiting.postMessage({ type: 'ACTIVAR' })
  return true
}

/* Recarga la página, esperando a que no haya un proceso en curso.
   Deja la marca para que la página nueva avise «Sistema actualizado»: sin ella la
   recarga se ve como un parpadeo inexplicable. */
export function recargarSeguro() {
  if (recargando) return
  const ir = () => {
    recargando = true
    marcarActualizacion(VERSION)
    window.location.reload()
  }
  if (!hayProcesoEnCurso()) return ir()
  const t = setInterval(() => {
    if (hayProcesoEnCurso()) return
    clearInterval(t)
    ir()
  }, ESPERA_PROCESO_MS)
}

/* Pregunta si hay worker nuevo, con un freno para no hacerlo a cada cambio de pestaña. */
function revisar() {
  if (!registro) return
  const ahora = Date.now()
  if (!debeRevisar(ahora, ultimaRevision)) return
  ultimaRevision = ahora
  registro.update().catch(() => {})
}

/* Arranca el service worker. Se llama una vez, desde main.jsx.
   ⚠️ Falla suave: sin soporte —o si el registro truena— la app funciona como
   siempre, solo que sin poder abrir sin red. Nunca debe impedir que cargue. */
export async function registrarSW() {
  if (import.meta.env.DEV) return              // en dev el caché estorba al HMR
  if (!('serviceWorker' in navigator)) return

  try {
    registro = await navigator.serviceWorker.register('/sw.js')

    /* Cuando el worker nuevo termina de instalarse se queda ESPERANDO. Solo
       cuenta como "versión nueva" si ya había uno controlando la página: en
       la primera visita no hay nada que actualizar. */
    if (registro.waiting && navigator.serviceWorker.controller) avisar()
    registro.addEventListener('updatefound', () => {
      const nuevo = registro.installing
      nuevo?.addEventListener('statechange', () => {
        if (nuevo.state === 'installed' && navigator.serviceWorker.controller) avisar()
      })
    })

    // El relevo ya ocurrió: recargar para tomar el bundle nuevo (salvo que la página ya lo traiga).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!recargarAlRelevo) { recargarAlRelevo = true; return }
      recargarSeguro()
    })

    setInterval(() => {
      ultimaRevision = Date.now()
      registro.update().catch(() => {})
    }, REVISAR_MS)

    /* Quien deja la pestaña abierta toda la noche, o suspende la laptop, vuelve y
       no debe esperar al temporizador: al volver a verla se revisa al instante. */
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') revisar()
    })
    window.addEventListener('online', revisar)
  } catch {
    /* Sin service worker la terminal opera igual mientras haya enlace; lo que
       pierde es el arranque en frío. No es motivo para no abrir. */
  }
}
