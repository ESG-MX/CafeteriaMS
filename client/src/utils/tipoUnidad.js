// ─────────────────────────────────────────────────────────────────────────
// CÓMO SE MUESTRA Y SE EDITA EL TIPO DE UNA UNIDAD — la parte pura (sin React).
//
// `clients.type` es un CONJUNTO de módulos ('comedor,hospital'). Las pantallas
// que lo pintan (listado de Clientes, Login, buscador de empresa, SinAcceso) y
// la que lo edita (el modal de Clientes) pasan por aquí, en vez de repetir
// `type === 'hospital' ? '🏥' : …` — que es justo lo que una unidad dual rompe.
// ─────────────────────────────────────────────────────────────────────────
import { M, MODULOS, modulosDe, normalizarTipo } from '../context/modulos'

/* Una entrada por módulo. Las llaves son M.*, no texto suelto: un módulo nuevo
   sin insignia lo reclama tipoUnidad.test.js y no una pantalla en blanco. */
export const INSIGNIAS = {
  [M.COMEDOR]:  { icono: '🍽️', etiqueta: 'Comedor',  clase: 'bg-gray-100 text-gray-600' },
  [M.HOSPITAL]: { icono: '🏥', etiqueta: 'Hospital', clase: 'bg-blue-100 text-blue-700' },
  [M.RETAIL]:   { icono: '🛒', etiqueta: 'Retail',   clase: 'bg-amber-100 text-amber-700' },
}

/* Los módulos de la unidad, listos para pintar. Un valor ausente o ilegible se
   lee como comedor —igual que siempre lo hicieron el listado y el servidor— en
   vez de dejar la celda vacía. */
export const insigniasDe = (tipo) => {
  const modulos = modulosDe(tipo)
  return (modulos.length ? modulos : [M.COMEDOR])
    .map(modulo => ({ modulo, ...INSIGNIAS[modulo] }))
}

export const iconosDe = (tipo) => insigniasDe(tipo).map(i => i.icono).join('')

// 'Comedor + Hospital'
export const etiquetaDeTipo = (tipo) => insigniasDe(tipo).map(i => i.etiqueta).join(' + ')

/* Qué texto guarda el modal al marcar o desmarcar un módulo.

   · Retail es EXCLUSIVO: marcarlo borra lo demás, y marcar comedor u hospital
     sobre una unidad retail la deja sin retail. Pick & Go filtra
     clients.type='retail' con igualdad: 'comedor,retail' la sacaría de su
     catálogo sin avisar.
   · Una unidad no puede quedarse SIN módulos: desmarcar el último no hace nada.
   · Siempre devuelve el texto canónico ('comedor,hospital'), sea cual sea el
     orden en que se fueron marcando. */
export function alternarModulo(tipoActual, modulo, activo) {
  // Sin tipo de partida el modal parte de comedor (es el default de la columna).
  const parte = modulosDe(tipoActual)
  const actual = parte.length ? parte : [M.COMEDOR]
  if (modulo === M.RETAIL) return activo ? M.RETAIL : normalizarTipo(actual)

  const sinRetail = actual.filter(m => m !== M.RETAIL)
  const siguiente = activo
    ? [...sinRetail, modulo]
    : sinRetail.filter(m => m !== modulo)

  return normalizarTipo(siguiente) ?? normalizarTipo(actual)
}

// Los módulos que se eligen con casilla (retail va aparte, como opción única).
export const MODULOS_CON_CASILLA = MODULOS.filter(m => m !== M.RETAIL)
