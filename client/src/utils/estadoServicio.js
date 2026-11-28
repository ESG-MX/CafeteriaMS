import { esFalloDeRed, esTimeout } from './conexion'

/* ─────────────────────────────────────────────────────────────────────────
   ¿EL SISTEMA ESTÁ CONTESTANDO? — la lógica de los avisos de "actualizando".

   Cuando se despliega, el App Service se reinicia uno o dos minutos y las
   pantallas abiertas ven peticiones que fallan sin saber por qué. Aquí se
   decide QUÉ CUENTA como "el sistema no está disponible" y se guarda el estado;
   dibujarlo es de `components/AvisoServicio.jsx`.

   Es lógica pura (sin DOM ni React): el `vitest` de este repo corre en `node`.
   El estado vive en este módulo y no en React para que `api.js` —que no es un
   componente— pueda avisar desde su interceptor.
───────────────────────────────────────────────────────────────────────── */

export const ESTADO = {
  ok:           'ok',
  actualizando: 'actualizando',   // el servidor contestó 502/503/504: se está reiniciando
  sinConexion:  'sin-conexion',   // ni siquiera hubo respuesta: la red del usuario o el servidor caído
}

export const MENSAJES = {
  [ESTADO.actualizando]:
    'El sistema se está actualizando. Espera unos minutos y vuelve a intentar; lo que tienes en pantalla no se pierde.',
  [ESTADO.sinConexion]:
    'Sin conexión con el servidor. Revisa tu internet; en cuanto vuelva, este aviso se quita solo.',
}

/* Errores de PUERTA DE ENLACE (mismo criterio que `centralNoRespondio` en
   conexion.js): el servicio caído o reiniciándose. */
const GATEWAY = [502, 503, 504]

/* Cada cuánto se pregunta si el sistema volvió, MIENTRAS el aviso está puesto. */
export const INTERVALO_SONDA_MS = 10_000

/* Pantallas que ya tienen su propio indicador de conexión (sondeo, cola de
   cobros): un segundo aviso encima solo estorbaría. */
const RUTAS_CON_INDICADOR_PROPIO = ['/scanner', '/pos']
export const muestraAvisoServicio = (pathname = '') =>
  !RUTAS_CON_INDICADOR_PROPIO.some(r => pathname === r || pathname.startsWith(r + '/'))

/* ¿Este error significa que el sistema no está disponible?
   🚨 Un TIMEOUT no cuenta: un Excel de facturación puede tardar más de 30 s y
   eso no quiere decir que el sistema esté caído. Tampoco una petición cancelada
   a propósito (el usuario cambió de pantalla). Y un 500, 401 o 403 es una
   respuesta: el servidor ESTÁ ahí, aunque la operación fallara. */
export function clasificarFallo(e) {
  if (!e) return null
  if (e.response) return GATEWAY.includes(e.response.status) ? ESTADO.actualizando : null
  if (e.code === 'ERR_CANCELED' || e.name === 'CanceledError') return null
  if (esTimeout(e)) return null
  return esFalloDeRed(e) ? ESTADO.sinConexion : null
}

let estado = ESTADO.ok
let ultimoFallo = 0
const oyentes = new Set()

export const estadoActual = () => estado

/* Se suscribe a los cambios. Avisa al instante con el estado actual y devuelve la baja. */
export function alCambiarEstado(fn) {
  oyentes.add(fn)
  fn(estado)
  return () => oyentes.delete(fn)
}

const poner = (nuevo) => {
  if (nuevo === estado) return
  estado = nuevo
  oyentes.forEach(fn => fn(estado))
}

/* Una petición falló. Si el fallo significa "sistema no disponible" se marca;
   si el servidor contestó (aunque fuera con error de negocio) está vivo. */
export function registrarFallo(e, ahora = Date.now()) {
  const c = clasificarFallo(e)
  if (c) {
    ultimoFallo = ahora
    poner(c)
    return
  }
  // Respondió algo que no es de puerta de enlace: el servidor contestó.
  if (e?.response) registrarExito(e.config?.__t0)
}

/* Una petición tuvo respuesta. `inicio` es cuándo SALIÓ.
   🚨 Una petición que salió ANTES del último fallo no prueba que el sistema
   volvió: puede ser una respuesta rezagada de justo antes del reinicio. Sin esta
   guarda, el aviso parpadearía con cada petición que estaba en vuelo. */
export function registrarExito(inicio) {
  if (typeof inicio === 'number' && inicio < ultimoFallo) return
  poner(ESTADO.ok)
}

/* Solo para las pruebas */
export function _reiniciar() {
  estado = ESTADO.ok
  ultimoFallo = 0
  oyentes.clear()
}
