import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   TASA DE IVA.

   La regla existía por duplicado con defaults OPUESTOS: al guardar el producto
   un valor inválido caía en 16 % y al registrar la venta en 0 %. Mandaba el de
   la venta, porque `order_items.tax_rate` congela la tasa de la línea, así que
   un campo vacío dejaba la venta reportada como exenta.

   El cliente pagó lo mismo; lo que quedaba mal era el IVA declarado.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { taxOf, TAX_RATES, DEFAULT_TAX } = require('./tax.js')

describe('catálogo de tasas', () => {
  it('son 0, 8 y 16, con 16 por defecto', () => {
    expect(TAX_RATES).toEqual([0, 8, 16])
    expect(DEFAULT_TAX).toBe(16)
  })
})

describe('tasas válidas elegidas a propósito', () => {
  // 0 % es legítimo: alimentos básicos
  it('se respetan tal cual', () => {
    for (const v of [0, 8, 16]) expect(taxOf(v), `tasa ${v}`).toBe(v)
  })

  it('también si llegan como texto (vienen de un <select>)', () => {
    expect(taxOf('0')).toBe(0)
    expect(taxOf('8')).toBe(8)
    expect(taxOf('16')).toBe(16)
  })
})

describe('valor ausente o vacío', () => {
  /* 🚨 El corazón del arreglo: `Number(null)` y `Number('')` dan 0, que sí está
     en el catálogo, así que antes se colaban como tasa cero. */
  it('cae en 16 %, NO en tasa cero', () => {
    for (const v of [null, undefined, '', '   ', '\t', false, true])
      expect(taxOf(v), `valor ${JSON.stringify(v)}`).toBe(16)
  })
})

describe('valor fuera del catálogo', () => {
  it('cae en 16 %', () => {
    for (const v of [21, 15.5, -8, 100, 'abc', NaN, Infinity, {}, []])
      expect(taxOf(v), `valor ${JSON.stringify(v)}`).toBe(16)
  })

  // Un arreglo con un número dentro NO cuenta como esa tasa
  it('no se deja engañar por un arreglo de un elemento', () => {
    expect(taxOf([0])).toBe(16)
    expect(taxOf(['8'])).toBe(16)
  })
})
