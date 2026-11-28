// ─────────────────────────────────────────────────────────────────────────
// ESTADO DE CONEXIÓN — la parte pura (sin React ni axios).
//
// 🚨 La red NO debe estar en la ruta crítica del cobro. El 27-ago-2026 Demo Company A
// operó con enlace degradado: cada cobro se quedaba esperando porque axios no
// tenía timeout (default 0 = infinito), y la caja quedó detenida con fila.
//
// ⚠️ Red lenta y red caída son lo mismo PARA EL CAJERO. La diferencia es
// interna; lo que nunca debe pasar es que la pantalla se quede esperando.
// ─────────────────────────────────────────────────────────────────────────

/* Umbral del camino del cobro. Corto a propósito: si la central no contestó en
   este tiempo, seguir esperando no ayuda a nadie que esté formado.
   Va por variable del BUNDLE (VITE_*), no del App Service: el timeout lo aplica
   el navegador del kiosco, no el servidor. */
export const TIMEOUT_COBRO =
  Number(import.meta.env?.VITE_TIMEOUT_COBRO) || 2500

/* Red de seguridad para todo lo demás. Generoso porque aquí caen operaciones
   legítimamente lentas —generar un Excel de facturación del mes, subir una
   plantilla de 200 empleados— que con 2.5 s se romperían. Lo que evita es la
   espera INFINITA, que es el defecto real. */
export const TIMEOUT_GENERAL =
  Number(import.meta.env?.VITE_TIMEOUT_GENERAL) || 30000

/* ¿El fallo fue de RED, o el servidor contestó que no?
   Distinguirlos importa: un rechazo de negocio ("límite diario alcanzado") se
   le dice al empleado; un fallo de red se le dice al cajero, y son acciones
   distintas. axios deja `response` en undefined cuando nunca hubo respuesta. */
export const esFalloDeRed = (e) =>
  Boolean(e) && !e.response

/* Errores de PUERTA DE ENLACE: el App Service caído, reiniciándose o detrás de
   un balanceador que no lo alcanza. Azure los devuelve como 502/504, y 503
   cuando el sitio está detenido. */
const GATEWAY = [502, 503, 504]

/* ¿La central llegó a PROCESAR la petición?
   🚨 No basta con preguntar si hubo respuesta. Un 503 de Azure es una
   respuesta —así que `esFalloDeRed` da false— pero el cobro no se evaluó ni se
   registró: para el cajero es idéntico a que no hubiera red, y la terminal
   tiene que poder cobrar contra su copia local.
   ⚠️ Un 500 NO entra: ahí el servidor SÍ atendió y su código falló. Cobrar en
   local taparía un defecto real, y encima con datos que la central pudo haber
   rechazado. */
export const centralNoRespondio = (e) =>
  esFalloDeRed(e) || GATEWAY.includes(e?.response?.status)

/* Un timeout es un fallo de red con un matiz que sí importa: la petición PUDO
   haber llegado. En el cobro eso significa que el consumo quizá sí se registró. */
export const esTimeout = (e) =>
  esFalloDeRed(e) && (e?.code === 'ECONNABORTED' || /timeout/i.test(e?.message || ''))

/* El aviso de "no hay red". Constante porque lo dice también el lector de
   huella cuando no tiene con qué identificar (useLectorHuella.js): los dos
   casos son el mismo para el cajero y deben leerse igual. */
export const MENSAJE_SIN_RED = 'Sin conexión con la central. Revisa el enlace de la unidad.'

/* Qué se le dice al cajero. El mensaje del timeout NO promete que falló: dice
   que no se pudo confirmar, y que el anti-duplicado de 60 s protege el
   reintento. Prometer un fallo que no ocurrió lleva a cobrar dos veces. */
export function mensajeDeFallo(e) {
  if (esTimeout(e))
    return 'La red no respondió a tiempo. No se pudo confirmar el cobro: ' +
           'vuelve a intentarlo — si ya se había registrado, el sistema lo detecta.'
  if (esFalloDeRed(e))
    return MENSAJE_SIN_RED
  /* Una puerta de enlace caída responde HTML, no el JSON de la app: sin esto
     el cajero leía "Error al procesar el cobro", que suena a dato mal tecleado
     y manda a revisar el lugar equivocado. */
  if (centralNoRespondio(e))
    return 'La central no está respondiendo. Los cobros se están guardando en esta terminal.'
  return e?.response?.data?.error || 'Error al procesar el cobro'
}

/* Estado que se muestra de forma permanente. Se deriva de peticiones REALES,
   no de `navigator.onLine`, que solo sabe si hay cable/wifi — no si la central
   se alcanza. Una unidad con enlace Telcel levantado y sin ruta a Azure
   aparecería "en línea" y estaría muerta. */
export const ESTADOS = Object.freeze({
  linea:      { clave: 'linea',      etiqueta: 'En línea',      color: 'verde' },
  degradado:  { clave: 'degradado',  etiqueta: 'Red lenta',     color: 'ambar' },
  sinServicio:{ clave: 'sinServicio',etiqueta: 'Sin conexión',  color: 'rojo'  },
})

/* Traduce el resultado de un sondeo a estado. `ms` es la latencia medida.
   ⚠️ `degradado` usa el MISMO umbral que el cobro: si la central tarda más de
   lo que el cobro está dispuesto a esperar, el indicador ya debe avisarlo. */
export function estadoDe({ ok, ms, umbral = TIMEOUT_COBRO }) {
  if (!ok) return ESTADOS.sinServicio
  return ms >= umbral ? ESTADOS.degradado : ESTADOS.linea
}

/* ¿Hay enlace con la central, aunque sea lento?
   🚨 No es lo mismo que "en línea", y confundirlos tenía consecuencia: la cola
   de cobros solo subía con el enlace PERFECTO, así que una unidad en
   `degradado` —la central contesta, tarda— acumulaba cobros que solo existen
   en esa máquina sin intentar subirlos ni una vez.
   ⚠️ Vale para trabajo de FONDO (subir la cola, refrescar la copia), nunca
   para el camino del cobro: ahí `degradado` sigue siendo tan malo como caído
   porque hay alguien formado esperando. */
export const hayEnlace = (estado) => estado?.clave !== ESTADOS.sinServicio.clave

/* Identificador de un INTENTO de cobro, para que el reintento no duplique.
   🚨 Nace en la CAJA, no en el servidor: si lo diera el servidor haría falta
   una ida y vuelta antes de cobrar — justo lo que no hay cuando la red falla.
   `randomUUID` exige contexto seguro (https o localhost); el respaldo cubre un
   kiosco servido por http en la red interna. */
export function nuevaClave() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  } catch { /* sin crypto: se usa el respaldo */ }
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
}
