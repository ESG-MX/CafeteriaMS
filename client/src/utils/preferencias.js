// ─────────────────────────────────────────────────────────────────────────
// PREFERENCIAS DE ESTA MÁQUINA (densidad de tabla, paneles plegados).
//
// Van en localStorage y no en el perfil del usuario a propósito: la misma
// cuenta se usa desde una terminal y desde la laptop del gestor, y no tienen
// por qué verse igual. Mismo criterio que la impresora de PrinterSelect.
// ─────────────────────────────────────────────────────────────────────────
const PREFIJO = 'cms_pref_'

const almacen = (s) => s ?? (typeof localStorage !== 'undefined' ? localStorage : null)

/* ⚠️ localStorage TRUENA en modo privado o con el almacenamiento bloqueado.
   Falla suave: se pierde la preferencia, no la pantalla. */
export function leerPref(clave, porDefecto, storage) {
  try {
    const v = almacen(storage)?.getItem(PREFIJO + clave)
    return v === null || v === undefined ? porDefecto : JSON.parse(v)
  } catch { return porDefecto }
}

export function guardarPref(clave, valor, storage) {
  try { almacen(storage)?.setItem(PREFIJO + clave, JSON.stringify(valor)) } catch { /* sin persistencia */ }
  return valor
}
