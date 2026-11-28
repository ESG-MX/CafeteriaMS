/* Esc cierra el modal de ARRIBA — lógica pura (el hook `useCerrarConEsc` solo la conecta al teclado).

   Cada modal abierto se REGISTRA en una pila; Esc cierra solo el último. Sin la pila, un modal sobre otro
   (p. ej. la firma de un vale sobre su formulario) se cerraría de golpe junto con el de abajo.

   Un Esc que alguien ya atendió (`defaultPrevented`) no cuenta: es lo que hace `SearchSelect` al cerrar su
   lista, para que ese primer Esc cierre la lista y el segundo, el modal. */
const pila = []

export function registrar(alCerrar) {
  const modal = { alCerrar }
  pila.push(modal)
  return () => { const i = pila.indexOf(modal); if (i >= 0) pila.splice(i, 1) }
}

/* ¿Este evento cierra un modal? Devuelve true si cerró uno. */
export function alPresionar(e) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || !pila.length) return false
  pila[pila.length - 1].alCerrar()
  return true
}

export const abiertos = () => pila.length
