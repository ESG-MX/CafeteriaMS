/* Cola de cobros del comedor. Ver CLAUDE.md → Cola de cobros.

   🚨 Un cobro no es una entrega de charolas: cada renglón es una COMIDA YA
   SERVIDA. En `colaEntregas` un rechazo se tira; aquí se conserva marcado,
   porque tirarlo es regalar la comida y borrar la evidencia de que ocurrió. */
import { esFalloDeRed } from './conexion'
import { almacenIndexedDB, almacenMemoria } from './almacenLocal'

export const DB = 'cms_cobros'
export const STORE = 'pendientes'

/* Toda la política de la cola, pura: 'subido' | 'rechazado' | 'esperar'.

   🚨 El cobro tiene contrato propio: un rechazo de negocio llega como HTTP 200
   con `status:'rejected'`. Mirar solo el código HTTP daría por subido un cobro
   que la central no registró.
   Un 5xx puede pasar solo, así que espera; un 4xx no cambiaría por reintentar
   y dejaría la cola atascada.

   🚨 El 401 es la EXCEPCIÓN entre los 4xx: no habla del cobro sino de la
   sesión. Tras un corte de más de 30 min el token del kiosco caduca, y al
   volver el enlace la subida puede salir antes que la renovación. Contarlo
   como rechazo marcaba cada comida del corte como rechazada —y una rechazada
   no se reintenta sola—. Espera: se resuelve al renovar o volver a entrar. */
export function clasificar(respuesta, error) {
  if (error) {
    if (esFalloDeRed(error)) return 'esperar'
    const codigo = error?.response?.status ?? 0
    return codigo >= 500 || codigo === 401 ? 'esperar' : 'rechazado'
  }
  return respuesta?.status === 'approved' ? 'subido' : 'rechazado'
}

const motivoDe = (respuesta, error) =>
  respuesta?.reason || error?.response?.data?.error || 'La central no aceptó el cobro'

/* El renglón que ya trae esta clave, esté pendiente o rechazado. */
export async function buscarEnCola(almacen, clave) {
  if (!clave) return null
  return (await almacen.listar()).find(i => i.cobro?.client_request_id === clave) || null
}

/* `cobro` va tal cual a la central; `local` es lo que la pantalla muestra.
   🚨 UNA clave, UN renglón. Tras un F5 sin red el lector relee los últimos
   2 min y los mismos eventos vuelven a entrar con la MISMA clave: se
   encolaban otra vez y "2 por enviar" pasaba a "4". La central descartaba los
   repetidos al subir, así que no había doble cargo, pero el número que dice
   qué se pierde si se apaga el equipo mentía. Reproducido el 23-sep-2026.
   Cuenta también un rechazado: re-encolarlo lo sacaría de la vista del
   operador como si fuera nuevo. Un cobro SIN clave se encola siempre — no hay
   con qué compararlo. */
export async function encolar(almacen, { cobro, local }, ahora = Date.now()) {
  const previo = await buscarEnCola(almacen, cobro?.client_request_id)
  if (previo) return { duplicada: true, item: previo }
  await almacen.agregar({ cobro, local, encolada_en: new Date(ahora).toISOString(), resuelta: null })
  return { duplicada: false, item: null }
}

export const pendientes = async (almacen) =>
  (await almacen.listar()).filter(i => !i.resuelta)

export const rechazadas = async (almacen) =>
  (await almacen.listar()).filter(i => i.resuelta)

// El operador da por vista una rechazada: es la única forma de que salga.
export const descartar = (almacen, id) => almacen.quitar(id)

export async function conteo(almacen) {
  const filas = await almacen.listar()
  return {
    pendientes: filas.filter(i => !i.resuelta).length,
    rechazadas: filas.filter(i => i.resuelta).length,
  }
}

/**
 * Sube lo pendiente. `enviar` devuelve lo que contestó la central, o lanza.
 *
 * 🚨 Se detiene al primer 'esperar' en vez de seguir: los cobros salieron en
 * una secuencia y el orden importa; sin red, insistir con los otros 40 solo
 * gasta el kiosco.
 *
 * `alSubir(item, respuesta)` avisa de cada cobro que la central confirmó, para
 * que el kiosco recuerde su clave (utils/clavesRecientes.js). Si falla, el
 * cobro igual sale de la cola: ya está en la central.
 */
export async function sincronizar(almacen, enviar, ahora = Date.now(), { alSubir } = {}) {
  let subidos = 0, rechazados = 0
  for (const item of await pendientes(almacen)) {
    let respuesta = null, error = null
    try { respuesta = await enviar(item.cobro) } catch (e) { error = e }

    const que = clasificar(respuesta, error)
    if (que === 'esperar') break

    if (que === 'subido') {
      await almacen.quitar(item.id)
      try { alSubir?.(item, respuesta) } catch { /* recordar es un extra */ }
      subidos++
      continue
    }

    await almacen.marcar(item.id, {
      resuelta: 'rechazado',
      motivo: motivoDe(respuesta, error),
      resuelta_en: new Date(ahora).toISOString(),
    })
    rechazados++
  }
  return { subidos, rechazados, ...(await conteo(almacen)) }
}

/* Sin IndexedDB (modo privado) cae a memoria: la cola dura lo que la pestaña,
   que es peor que persistir y mucho mejor que no poder cobrar. */
export function almacenDeCobros() {
  try {
    if (typeof indexedDB !== 'undefined') return almacenIndexedDB(DB, STORE)
  } catch { /* sin IndexedDB */ }
  return almacenMemoria()
}
