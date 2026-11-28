import { describe, it, expect } from 'vitest'
import { leerPref, guardarPref } from './preferencias.js'

// Doble de localStorage: las pruebas corren en node, sin DOM (ver vitest.config.js)
const fakeStorage = () => {
  const m = new Map()
  return {
    getItem: (k) => m.has(k) ? m.get(k) : null,
    setItem: (k, v) => m.set(k, String(v)),
    _claves: () => [...m.keys()],
  }
}

describe('preferencias de la máquina', () => {
  it('guarda y devuelve el valor', () => {
    const s = fakeStorage()
    guardarPref('compacto', true, s)
    expect(leerPref('compacto', false, s)).toBe(true)
  })

  it('sin guardar nada devuelve el default', () => {
    expect(leerPref('compacto', false, fakeStorage())).toBe(false)
  })

  /* 🚨 `false` guardado NO es "no hay preferencia": si se leyera como ausente,
     apagar el modo compacto no se recordaría nunca. */
  it('distingue un false guardado de la ausencia', () => {
    const s = fakeStorage()
    guardarPref('compacto', false, s)
    expect(leerPref('compacto', true, s)).toBe(false)
  })

  it('las claves van con prefijo propio (no chocan con la sesión)', () => {
    const s = fakeStorage()
    guardarPref('compacto', true, s)
    expect(s._claves()[0]).toMatch(/^cms_pref_/)
    expect(s._claves()[0]).not.toBe('cms_session')
  })

  /* ⚠️ localStorage truena en modo privado. Se pierde la preferencia, nunca
     la pantalla. */
  const roto = { getItem: () => { throw new Error('bloqueado') },
                 setItem: () => { throw new Error('bloqueado') } }

  it('un almacenamiento bloqueado cae al default sin tronar', () => {
    expect(() => guardarPref('compacto', true, roto)).not.toThrow()
    expect(leerPref('compacto', 'def', roto)).toBe('def')
  })

  it('un valor corrupto cae al default', () => {
    const s = fakeStorage()
    s.setItem('cms_pref_compacto', '{no es json')
    expect(leerPref('compacto', false, s)).toBe(false)
  })
})
