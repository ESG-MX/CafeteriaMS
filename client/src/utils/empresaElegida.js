// ─────────────────────────────────────────────────────────────────────────
// EMPRESA ELEGIDA — la parte pura (sin React, sin window).
//
// Una cuenta de empresas asignadas (super_consulta) elige la empresa EN LA
// PANTALLA, y ese dato lo comparten las pantallas y el pie del menú. Vive aquí:
//   · en `sessionStorage` (por pestaña): una pestaña nueva, o volver a entrar, arranca
//     SIEMPRE en la empresa del token — una elección que sobrevive días es la que
//     te hace consultar la empresa equivocada sin darte cuenta;
//   · acotada al USUARIO: en una máquina compartida, lo elegido por una cuenta no
//     debe heredarlo la siguiente.
// El servidor es quien manda: valida cada petición contra user_clients (403 si no
// está asignada). Esto solo recuerda qué se eligió.
// ─────────────────────────────────────────────────────────────────────────

export const LLAVE_EMPRESA_ELEGIDA = 'cms_empresa_elegida'

// Id numérico válido (>0). Lo guardado puede venir alterado o vacío.
const idValido = (v) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

/* Lee lo guardado. `null` si no hay, si es de OTRO usuario o si no se puede leer:
   cualquiera de esas cosas equivale a "no se eligió nada". */
export function leerElegida(texto, usuarioId) {
  if (!texto || usuarioId == null) return null
  try {
    const d = JSON.parse(texto)
    const id = idValido(d?.id)
    if (!id || String(d?.usuario) !== String(usuarioId)) return null
    return { id, name: typeof d.name === 'string' ? d.name : '' }
  } catch { return null }
}

// Lo que se escribe. Sin empresa → `null` = borrar (vuelve a la del token).
export function textoDeElegida(usuarioId, empresa) {
  const id = idValido(empresa?.id)
  if (!id || usuarioId == null) return null
  return JSON.stringify({ usuario: usuarioId, id, name: empresa?.name || '' })
}

/* La empresa con la que se trabaja AHORA: la elegida si la hay, si no la del token. */
export function empresaVigente({ guardada, deToken }) {
  const base = { id: idValido(deToken?.id), name: deToken?.name || '' }
  return guardada ? { id: guardada.id, name: guardada.name || base.name } : base
}

/* El `client_id` con el que ARRANCA el estado de una pantalla.
   · super_admin: '' = todas (como siempre).
   · empresas asignadas: la elegida (o la del token). NUNCA vacío: no hay «Todas».
   · los demás: la de su token. */
export function clientIdInicial({ esAdmin, elegida, deToken }) {
  if (esAdmin) return ''
  const id = idValido(elegida) ?? idValido(deToken)
  return id ? String(id) : ''
}

/* Lleva la empresa elegida a una petición. Para una cuenta de empresas asignadas TODO `GET`
   debe llevarla: si una pantalla (o una nueva) olvida mandarla, el servidor la acotaría a la
   del token y se vería la empresa A con el nombre de la B — el error silencioso que esto
   existe para evitar. Reglas:
   · solo GET (esta cuenta es de solo lectura);
   · lo que la pantalla manda por su cuenta GANA (un `client_id` en la URL o en `params`);
   · `/auth/*` queda fuera: es de su propia cuenta. */
export function conEmpresaElegida(config, id) {
  const n = idValido(id)
  if (!n || !config) return config
  if (String(config.method || 'get').toLowerCase() !== 'get') return config
  if (/^\/?auth(\/|\?|$)/.test(String(config.url || ''))) return config
  if (/[?&]client_id=/.test(String(config.url || ''))) return config

  const p = config.params
  if (typeof URLSearchParams !== 'undefined' && p instanceof URLSearchParams) {
    if (p.get('client_id')) return config
    const q = new URLSearchParams(p); q.set('client_id', String(n))
    return { ...config, params: q }
  }
  const propio = p?.client_id
  if (propio !== undefined && propio !== null && propio !== '') return config
  return { ...config, params: { ...(p || {}), client_id: n } }
}

/* ¿Lo guardado sigue siendo una de las asignadas? Una asignación retirada (o una
   empresa dada de baja) deja la elección colgando: el servidor la rechazaría con 403
   en cada pantalla. Si ya no está en la lista, se descarta y se vuelve a la del token. */
export const sigueAsignada = (guardada, asignadas) =>
  !guardada || (Array.isArray(asignadas) && asignadas.some(c => Number(c.id) === guardada.id))
