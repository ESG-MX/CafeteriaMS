import { describe, it, expect } from 'vitest'
import { sinAcentos, coincide } from './texto.js'

/* Un buscador que no encuentra a alguien que SÍ está se lee como que el
   empleado no existe — y de ahí sale un alta duplicada. */

describe('sinAcentos', () => {
  it.each([
    ['Alemán', 'aleman'], ['Fernandéz', 'fernandez'],
    ['GARCÍA', 'garcia'], ['Muñoz', 'munoz'], ['Ibáñez', 'ibanez'],
  ])('%s → %s', (a, b) => expect(sinAcentos(a)).toBe(b))

  it.each([[null], [undefined], [0]])('un valor no textual (%s) no truena', (v) => {
    expect(() => sinAcentos(v)).not.toThrow()
  })
})

describe('coincide', () => {
  const EMP = ['Alemán Martinez Juan Luis', '50000113']

  it('encuentra pese al acento, en los dos sentidos', () => {
    expect(coincide('aleman', ...EMP)).toBe(true)
    expect(coincide('Alemán', ...EMP)).toBe(true)
  })

  it('busca también por número de empleado', () => {
    expect(coincide('50000113', ...EMP)).toBe(true)
    expect(coincide('0113', ...EMP)).toBe(true)
  })

  /* 🚨 El padrón mezcla "APELLIDO NOMBRE" con "Nombre Apellido": exigir la
     frase completa obligaría a adivinar cómo lo capturaron. */
  it('acepta las palabras en cualquier orden', () => {
    expect(coincide('juan aleman', ...EMP)).toBe(true)
    expect(coincide('lydia aguirre', 'AGUIRRE BANDA LYDIA', '70000001')).toBe(true)
  })

  it('exige TODAS las palabras, no cualquiera', () => {
    expect(coincide('juan perez', ...EMP)).toBe(false)
  })

  it.each([[''], ['   '], [null], [undefined]])('sin búsqueda (%s) pasa todo', (q) => {
    expect(coincide(q, ...EMP)).toBe(true)
  })

  it('no confunde a quien no está', () => {
    expect(coincide('rodriguez', ...EMP)).toBe(false)
  })

  it('tolera campos vacíos o nulos', () => {
    expect(() => coincide('juan', null, undefined, '')).not.toThrow()
    expect(coincide('juan', null, 'Juan')).toBe(true)
  })
})
