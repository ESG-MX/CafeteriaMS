// ─────────────────────────────────────────────────────────────────────────
// BÚSQUEDA DE TEXTO en las tablas del cliente.
//
// 🚨 Ignora acentos: los nombres se teclean de una credencial y de un Excel,
// y en el padrón conviven "Alemán" y "Fernandéz" con capturas sin acento.
// Buscar "aleman" y no encontrar nada se lee como que el empleado no existe.
// Mismo criterio que el COLLATE ..._CI_AI del servidor (censo, historial).
// ─────────────────────────────────────────────────────────────────────────

export const sinAcentos = (s) => String(s ?? '').toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')

/* Coincide si CADA palabra tecleada aparece en alguno de los campos.
   Por tokens y no por frase porque los nombres llegan en orden inconsistente
   —unos "APELLIDO NOMBRE", otros "Nombre Apellido"—: exigir la frase completa
   obligaría a adivinar cómo lo capturaron. */
export const coincide = (q, ...campos) => {
  const tokens = sinAcentos(q).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const heno = campos.map(sinAcentos).join(' ')
  return tokens.every(t => heno.includes(t))
}
