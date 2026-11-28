// ─────────────────────────────────────────────────────────────────────────
// NAVEGACIÓN POR TECLADO de una lista desplegable (SearchSelect): qué fila
// queda marcada al pulsar ↑ o ↓. Pura, porque vitest no monta React.
// Se detiene en los extremos (no da la vuelta): en una lista de dietas, pasar
// de la última a la primera sin querer es una forma de elegir mal.
// ─────────────────────────────────────────────────────────────────────────

// Índice marcado tras una tecla. -1 = no hay filas.
export function siguienteActivo(actual, tecla, total) {
  if (!(total > 0)) return -1
  if (tecla === 'ArrowDown') return actual < 0 ? 0 : Math.min(total - 1, actual + 1)
  if (tecla === 'ArrowUp')   return actual < 0 ? total - 1 : Math.max(0, actual - 1)
  return acotarActivo(actual, total)
}

// La lista se filtra mientras se teclea: el índice marcado nunca debe quedar fuera.
export function acotarActivo(actual, total) {
  if (!(total > 0)) return -1
  return Math.min(Math.max(Number.isInteger(actual) ? actual : 0, 0), total - 1)
}
