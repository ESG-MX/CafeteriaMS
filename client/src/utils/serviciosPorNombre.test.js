import { describe, it, expect } from 'vitest'
import { serviciosPorNombre } from './serviciosPorNombre'

const S = (id, name) => ({ id, name })

describe('serviciosPorNombre', () => {
  it('junta las dos «Cena» en una opción con los dos ids', () => {
    const r = serviciosPorNombre([S(2, 'Desayuno'), S(24, 'Comida'), S(25, 'Cena'), S(26, 'Cena')])
    expect(r.map(o => o.name)).toEqual(['Desayuno', 'Comida', 'Cena'])
    expect(r[2]).toEqual({ id: '25,26', name: 'Cena', ids: [25, 26] })
  })

  it('un servicio con nombre único queda con su id solo, como antes', () => {
    expect(serviciosPorNombre([S(2, 'Desayuno')])[0].id).toBe('2')
  })

  it('no distingue mayúsculas ni espacios de más; conserva el nombre de la primera aparición', () => {
    const r = serviciosPorNombre([S(1, 'Cena'), S(2, '  cena '), S(3, 'CENA')])
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ name: 'Cena', id: '1,2,3' })
  })

  it('conserva el orden de aparición y descarta los sin nombre', () => {
    const r = serviciosPorNombre([S(5, 'Comida'), S(6, ''), S(7, null), S(8, 'Desayuno'), S(9, 'Comida')])
    expect(r.map(o => o.name)).toEqual(['Comida', 'Desayuno'])
    expect(r[0].ids).toEqual([5, 9])
  })

  it('sin servicios, lista vacía', () => {
    expect(serviciosPorNombre()).toEqual([])
    expect(serviciosPorNombre([])).toEqual([])
  })
})
