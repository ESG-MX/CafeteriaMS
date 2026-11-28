import { describe, it, expect } from 'vitest'
import { siguienteActivo, acotarActivo } from './navegacionLista'

describe('siguienteActivo', () => {
  it('↓ baja una fila y ↑ sube una', () => {
    expect(siguienteActivo(0, 'ArrowDown', 5)).toBe(1)
    expect(siguienteActivo(3, 'ArrowUp', 5)).toBe(2)
  })

  it('se detiene en los extremos, no da la vuelta', () => {
    expect(siguienteActivo(4, 'ArrowDown', 5)).toBe(4)
    expect(siguienteActivo(0, 'ArrowUp', 5)).toBe(0)
  })

  it('sin fila marcada: ↓ empieza arriba y ↑ empieza abajo', () => {
    expect(siguienteActivo(-1, 'ArrowDown', 5)).toBe(0)
    expect(siguienteActivo(-1, 'ArrowUp', 5)).toBe(4)
  })

  it('sin filas no hay nada que marcar', () => {
    expect(siguienteActivo(0, 'ArrowDown', 0)).toBe(-1)
    expect(siguienteActivo(0, 'ArrowUp', 0)).toBe(-1)
    expect(siguienteActivo(0, 'ArrowDown', undefined)).toBe(-1)
  })

  it('otra tecla no mueve la marca', () => {
    expect(siguienteActivo(2, 'a', 5)).toBe(2)
    expect(siguienteActivo(9, 'Home', 5)).toBe(4)   // y si quedó fuera, se acota
  })

  it('una sola fila: las dos flechas se quedan en ella', () => {
    expect(siguienteActivo(0, 'ArrowDown', 1)).toBe(0)
    expect(siguienteActivo(0, 'ArrowUp', 1)).toBe(0)
  })
})

describe('acotarActivo', () => {
  it('mantiene un índice válido', () => expect(acotarActivo(2, 5)).toBe(2))
  it('si la lista se acortó al filtrar, baja a la última fila', () => expect(acotarActivo(7, 3)).toBe(2))
  it('un valor basura cae en la primera fila', () => {
    expect(acotarActivo(undefined, 3)).toBe(0)
    expect(acotarActivo(NaN, 3)).toBe(0)
    expect(acotarActivo(-4, 3)).toBe(0)
  })
  it('sin filas devuelve -1', () => expect(acotarActivo(0, 0)).toBe(-1))
})
