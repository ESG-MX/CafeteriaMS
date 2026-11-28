/* ─────────────────────────────────────────────────────────────────────────
   ¿HAY ALGO EN CURSO? — lo que NO se debe interrumpir con una recarga.

   Aplicar una versión nueva recarga la página, y recargar a media carga de
   empleados corta la petición: el servidor sigue procesando fila por fila (no
   hay transacción) y el usuario pierde el resumen. Aquí se cuenta lo que está en
   vuelo para que la actualización ESPERE.

   Cuenta lo que modifica datos (POST, PUT, PATCH, DELETE) y las DESCARGAS
   (`responseType: 'blob'`: un Excel de facturación tarda y recargar lo aborta).
   Una lectura normal no cuenta: recargar mientras se consulta una lista no tira nada.

   🚨 Cada petición caduca a los 2 minutos. Si una se queda colgada y nunca avisa
   que terminó, sin este tope bloquearía las actualizaciones para siempre.

   Lógica pura y sin React: el `vitest` de este repo corre en `node`.
───────────────────────────────────────────────────────────────────────── */

export const TTL_MS = 2 * 60 * 1000

const vivos = new Map()
let contador = 0

const LECTURAS = ['get', 'head', 'options']

/* ¿Esta petición es de las que no conviene interrumpir? */
export function cuentaComoProceso(config) {
  if (!config) return false
  const metodo = String(config.method || 'get').toLowerCase()
  if (!LECTURAS.includes(metodo)) return true
  return config.responseType === 'blob'
}

/* Anota que una petición salió. Devuelve su identificador, para cerrarla después. */
export function iniciarProceso(ahora = Date.now()) {
  const id = ++contador
  vivos.set(id, ahora)
  return id
}

/* Anota que terminó (bien, con error, por timeout o cancelada). Idempotente. */
export function terminarProceso(id) {
  if (id === undefined || id === null) return
  vivos.delete(id)
}

export function hayProcesoEnCurso(ahora = Date.now()) {
  for (const [id, t0] of vivos) {
    if (ahora - t0 > TTL_MS) vivos.delete(id)
  }
  return vivos.size > 0
}

/* Solo para las pruebas */
export function _reiniciar() {
  vivos.clear()
  contador = 0
}
