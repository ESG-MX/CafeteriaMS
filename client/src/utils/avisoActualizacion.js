/* ─────────────────────────────────────────────────────────────────────────
   LA MARCA "SE ACTUALIZÓ".

   Cuando la app se recarga para tomar una versión nueva, la página que sale y la
   que entra no se hablan. La que sale deja una marca en `sessionStorage` con la
   versión que tenía; la que entra la lee, avisa «Sistema actualizado» y la borra.

   `sessionStorage` y no `localStorage`: vale solo para esta pestaña, y una marca
   olvidada no debe salir días después. Aun así lleva vigencia.

   Lógica pura, con el almacén por parámetro: el `vitest` de este repo corre en
   `node`, donde no existe `sessionStorage`.
───────────────────────────────────────────────────────────────────────── */

export const LLAVE_ACTUALIZADO = 'cms_actualizado'

// Si entre la marca y la carga pasó más que esto, ya no es "justo ahora".
export const VIGENCIA_MARCA_MS = 2 * 60 * 1000

const almacenPorDefecto = () => {
  try { return typeof sessionStorage !== 'undefined' ? sessionStorage : null } catch { return null }
}

/* Se llama ANTES de recargar. Nunca debe impedir la recarga: si el almacén
   falla, simplemente no habrá aviso. */
export function marcarActualizacion(versionAnterior, almacen = almacenPorDefecto(), ahora = Date.now()) {
  try {
    almacen?.setItem(LLAVE_ACTUALIZADO, JSON.stringify({ desde: String(versionAnterior), ts: ahora }))
  } catch { /* sin aviso, pero la recarga sigue */ }
}

/* Se llama al ARRANCAR. Devuelve `{ desde }` si la página viene de una
   actualización reciente y la versión de verdad cambió; si no, `null`.
   Siempre borra la marca: se muestra una vez. */
export function tomarMarca(versionActual, almacen = almacenPorDefecto(), ahora = Date.now()) {
  let crudo
  try {
    crudo = almacen?.getItem(LLAVE_ACTUALIZADO) ?? null
    if (crudo !== null) almacen.removeItem(LLAVE_ACTUALIZADO)
  } catch { return null }
  if (crudo === null) return null

  let m
  try { m = JSON.parse(crudo) } catch { return null }
  if (!m || typeof m.ts !== 'number' || typeof m.desde !== 'string') return null
  if (ahora - m.ts > VIGENCIA_MARCA_MS || ahora - m.ts < 0) return null
  // Misma versión = no hubo actualización (p. ej. la primera visita, que también recarga).
  if (m.desde === String(versionActual)) return null
  return { desde: m.desde }
}
