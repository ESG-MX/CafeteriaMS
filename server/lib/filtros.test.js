import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { idsDeFiltro } = require('./filtros.js')

describe('idsDeFiltro', () => {
  it.each([[undefined], [null], [''], ['   ']])('%j = sin filtro (null)', (v) => {
    expect(idsDeFiltro(v)).toBeNull()
  })

  it('un id y una lista', () => {
    expect(idsDeFiltro('25')).toEqual([25])
    expect(idsDeFiltro(25)).toEqual([25])
    expect(idsDeFiltro('25,26')).toEqual([25, 26])
    expect(idsDeFiltro(' 25 , 26 ')).toEqual([25, 26])
  })

  it('no repite ids', () => {
    expect(idsDeFiltro('25,26,25')).toEqual([25, 26])
  })

  // 🚨 Lo inválido NO es «sin filtro»: es lista vacía, para que se devuelvan cero filas
  it.each([['abc'], ['25;DROP'], ['-1'], ['1.5'], [',']])('%j es inválido: lista vacía, no null', (v) => {
    expect(idsDeFiltro(v)).toEqual([])
  })

  it('descarta lo inválido y conserva lo válido', () => {
    expect(idsDeFiltro('25,x,26')).toEqual([25, 26])
  })

  it('acota la lista', () => {
    const muchos = Array.from({ length: 80 }, (_, i) => i + 1).join(',')
    expect(idsDeFiltro(muchos)).toHaveLength(50)
  })
})
