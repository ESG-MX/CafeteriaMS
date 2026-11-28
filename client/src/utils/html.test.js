import { describe, it, expect } from 'vitest'
import { esc } from './html'

describe('esc', () => {
  it('neutraliza las cinco que abren una etiqueta o un atributo', () => {
    expect(esc('<img src=x onerror="alert(1)">')).toBe('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;')
    expect(esc(`O'Brien & Hijos`)).toBe('O&#39;Brien &amp; Hijos')
  })

  it('escapa el & primero: no vuelve a escapar lo que ya escapó', () => {
    expect(esc('<')).toBe('&lt;')
    expect(esc('&lt;')).toBe('&amp;lt;')
  })

  it('el texto normal pasa tal cual (acentos, guiones, diagonales)', () => {
    expect(esc('Cuarto Piso - Traumatología / ala B, 3.º')).toBe('Cuarto Piso - Traumatología / ala B, 3.º')
  })

  it('vacío, null y undefined dan cadena vacía, nunca "undefined"', () => {
    expect(esc('')).toBe('')
    expect(esc(null)).toBe('')
    expect(esc(undefined)).toBe('')
  })

  it('un número se convierte a texto', () => {
    expect(esc(99)).toBe('99')
    expect(esc(0)).toBe('0')
  })
})
