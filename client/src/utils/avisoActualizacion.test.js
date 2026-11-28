import { describe, it, expect } from 'vitest'
import { marcarActualizacion, tomarMarca, LLAVE_ACTUALIZADO, VIGENCIA_MARCA_MS } from './avisoActualizacion.js'

/* ─────────────────────────────────────────────────────────────────────────
   LA MARCA "SE ACTUALIZÓ" — lo que la página que sale le deja a la que entra.
───────────────────────────────────────────────────────────────────────── */

const memoria = () => {
  const m = new Map()
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    _m: m,
  }
}
const T0 = 1_800_000_000_000

describe('marcar y tomar', () => {
  it('la página nueva ve de qué versión viene', () => {
    const s = memoria()
    marcarActualizacion('2026-11-06 11:05', s, T0)
    expect(tomarMarca('2026-11-06 17:10', s, T0 + 3_000)).toEqual({ desde: '2026-11-06 11:05' })
  })

  it('se muestra UNA vez: tomarla la borra', () => {
    const s = memoria()
    marcarActualizacion('v1', s, T0)
    expect(tomarMarca('v2', s, T0 + 1000)).not.toBe(null)
    expect(tomarMarca('v2', s, T0 + 2000)).toBe(null)
    expect(s._m.has(LLAVE_ACTUALIZADO)).toBe(false)
  })

  it('sin marca no hay aviso', () => {
    expect(tomarMarca('v2', memoria(), T0)).toBe(null)
  })

  it('🚨 si la versión es la misma no hubo actualización (la primera visita también recarga)', () => {
    const s = memoria()
    marcarActualizacion('v1', s, T0)
    expect(tomarMarca('v1', s, T0 + 1000)).toBe(null)
  })

  it('una marca vieja no sale días después', () => {
    const s = memoria()
    marcarActualizacion('v1', s, T0)
    expect(tomarMarca('v2', s, T0 + VIGENCIA_MARCA_MS + 1)).toBe(null)
  })

  it('una marca del futuro (reloj movido) se descarta', () => {
    const s = memoria()
    marcarActualizacion('v1', s, T0 + 60_000)
    expect(tomarMarca('v2', s, T0)).toBe(null)
  })

  it('basura en el almacén no truena ni muestra nada', () => {
    const s = memoria()
    s.setItem(LLAVE_ACTUALIZADO, '{no es json')
    expect(tomarMarca('v2', s, T0)).toBe(null)
    s.setItem(LLAVE_ACTUALIZADO, JSON.stringify({ desde: 5 }))
    expect(tomarMarca('v2', s, T0)).toBe(null)
  })
})

describe('un almacén que falla NUNCA debe impedir la recarga', () => {
  const roto = {
    getItem() { throw new Error('bloqueado') },
    setItem() { throw new Error('cuota llena') },
    removeItem() { throw new Error('bloqueado') },
  }

  it('marcar no lanza', () => {
    expect(() => marcarActualizacion('v1', roto, T0)).not.toThrow()
  })

  it('tomar no lanza y devuelve null', () => {
    expect(tomarMarca('v2', roto, T0)).toBe(null)
  })

  it('sin almacén (null) tampoco', () => {
    expect(() => marcarActualizacion('v1', null, T0)).not.toThrow()
    expect(tomarMarca('v2', null, T0)).toBe(null)
  })
})
