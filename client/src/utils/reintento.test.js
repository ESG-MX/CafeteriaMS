import { describe, it, expect } from 'vitest'
import { esperaDe } from './reintento.js'

/* El jitter se inyecta para poder afirmar algo: 0.5 deja la espera exacta,
   0 el piso (-20 %) y 1 el techo (+20 %). */
const exacto = { jitter: () => 0.5 }
const piso   = { jitter: () => 0 }
const techo  = { jitter: () => 1 }

describe('espera exponencial', () => {
  it.each([[0, 1000], [1, 2000], [2, 4000], [3, 8000], [4, 16000]])(
    'el intento %s espera %s ms', (n, ms) => {
      expect(esperaDe(n, exacto)).toBe(ms)
    })

  /* Sin tope, el intento 20 esperaría 12 días. Un corte largo debe seguir
     reintentando a un ritmo razonable, no rendirse ni dormirse. */
  it('se topa para no dormirse en un corte largo', () => {
    expect(esperaDe(20, exacto)).toBe(30000)
    expect(esperaDe(100, exacto)).toBe(30000)
  })

  it('el tope es configurable', () => {
    expect(esperaDe(10, { ...exacto, tope: 5000 })).toBe(5000)
  })
})

/* 🚨 Las tres unidades cuelgan del mismo operador. Sin jitter, al caerse el
   enlace TODOS los kioscos reintentarían en el mismo milisegundo y volverían a
   tirar la red justo cuando se recupera. */
describe('jitter', () => {
  it('reparte alrededor de la espera, ±20 %', () => {
    expect(esperaDe(2, piso)).toBe(3200)    // 4000 - 20 %
    expect(esperaDe(2, techo)).toBe(4800)   // 4000 + 20 %
  })

  it('nunca da 0 ni negativo', () => {
    for (const n of [0, 1, 5, 50])
      expect(esperaDe(n, piso)).toBeGreaterThan(0)
  })

  it('por default usa aleatoriedad real', () => {
    const muestras = new Set(Array.from({ length: 20 }, () => esperaDe(3)))
    expect(muestras.size).toBeGreaterThan(1)
  })
})

describe('entradas raras', () => {
  it.each([[-1], [null], [undefined], [NaN], ['dos']])(
    'un intento inválido (%s) cuenta como el primero', (v) => {
      expect(esperaDe(v, exacto)).toBe(1000)
    })

  it('un decimal se trunca hacia abajo', () => {
    expect(esperaDe(2.9, exacto)).toBe(4000)
  })
})
