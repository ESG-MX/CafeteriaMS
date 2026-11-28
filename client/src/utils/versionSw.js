/* ─────────────────────────────────────────────────────────────────────────
   LÓGICA PURA DEL RELEVO DEL SERVICE WORKER.

   Dos preguntas que `utils/actualizacion.js` necesita contestar y que no
   dependen de React ni del DOM:

   1. ¿La versión que espera ya es la que la página tiene?
      Un despliegue deja un worker nuevo "esperando", pero la NAVEGACIÓN va primero
      a la red: quien recarga o abre la app después del despliegue ya trae el
      código nuevo. Avisarle «hay una versión nueva» es un aviso falso. Para saberlo
      se lee el sello que el build escribe en `sw.js` y se compara con el de la página.

   2. ¿Toca revisar si hay versión nueva?
      Además del temporizador de 30 min, se revisa al volver a la pestaña y al
      volver la conexión, con un freno para no revisar a cada cambio de pestaña.

   Vive aparte para poder probarla: el `vitest` de este repo corre en `node`.
───────────────────────────────────────────────────────────────────────── */

/* La línea que `client/sw-plantilla.js` escribe: `const CACHE = 'cms-<sello del build>'`.
   🚨 Si alguien cambia ese formato, esto deja de reconocer el sello y el aviso falso
   vuelve (sale el banner de más). Una prueba lee la plantilla real y lo vigila. */
export const RE_SELLO = /const CACHE = 'cms-([^']+)'/

export function selloDeSw(texto) {
  const m = RE_SELLO.exec(String(texto ?? ''))
  return m ? m[1] : null
}

/* ¿El sello del worker que espera es el mismo de la página? Si no se pudo leer
   (null), NO se asume que sí: ante la duda se avisa. */
export const esMismaVersion = (sello, version) =>
  sello !== null && sello !== undefined && String(sello) === String(version)

/* Pide `sw.js` a la RED (no al caché) y devuelve su sello, o null si no se pudo. */
export async function selloDelServidor(fetchFn = globalThis.fetch, url = '/sw.js') {
  try {
    const r = await fetchFn(url, { cache: 'no-store' })
    if (!r?.ok) return null
    return selloDeSw(await r.text())
  } catch {
    return null
  }
}

// Mínimo entre dos revisiones disparadas por el usuario (volver a la pestaña, volver la red).
export const MIN_ENTRE_REVISIONES_MS = 60 * 1000

export const debeRevisar = (ahora, ultima) =>
  !Number.isFinite(ultima) || ahora - ultima >= MIN_ENTRE_REVISIONES_MS
