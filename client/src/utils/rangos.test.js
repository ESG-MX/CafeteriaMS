import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ymd, hace, RANGOS, rangoDe, fmtRango } from './rangos.js'

/* ⚠️ Todo esto se calcula en fecha LOCAL del navegador. Con `toISOString()`
   —que es lo natural de escribir— en México el día se adelanta a partir de las
   18:00 y "Hoy" traería lo de mañana. Por eso el reloj falso de estas pruebas
   se para justo en esa franja. */

// 2026-09-03 19:30 hora de México = 2026-09-04 01:30 UTC
const TARDE = new Date('2026-09-04T01:30:00Z')

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(TARDE) })
afterEach(() => vi.useRealTimers())

describe('ymd', () => {
  it('usa el día LOCAL, no el UTC', () => {
    // En UTC ya es día 4; en México sigue siendo 3
    expect(new Date().getUTCDate()).toBe(4)
    expect(ymd(new Date())).toBe('2026-09-03')
  })

  it('rellena mes y día a dos dígitos', () => {
    expect(ymd(new Date(2026, 0, 5))).toBe('2026-01-05')
  })
})

describe('rangos rápidos', () => {
  it.each([
    ['hoy',  { from: '2026-09-03', to: '2026-09-03' }],
    ['ayer', { from: '2026-09-02', to: '2026-09-02' }],
    ['7d',   { from: '2026-08-28', to: '2026-09-03' }],   // hoy incluido
    ['30d',  { from: '2026-08-05', to: '2026-09-03' }],
    ['mes',  { from: '2026-09-01', to: '2026-09-03' }],
  ])('%s', (id, esperado) => {
    expect(rangoDe(id)).toEqual(esperado)
  })

  // "Últimos 7 días" son 7 contando hoy, no 8
  it('los rangos de N días incluyen hoy', () => {
    const { from, to } = rangoDe('7d')
    const dias = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1
    expect(dias).toBe(7)
  })

  /* "Este mes" arranca el día 1, no hace 30 días: es lo que espera quien
     concilia por mes. */
  it('este mes arranca el día 1', () => {
    expect(rangoDe('mes').from.endsWith('-01')).toBe(true)
  })

  it('un id que no existe no truena', () => {
    expect(rangoDe('lo-que-sea')).toBeNull()
  })

  it('todos los rangos tienen etiqueta y devuelven from/to', () => {
    for (const r of RANGOS) {
      expect(r.label.length).toBeGreaterThan(2)
      expect(r.calc()).toMatchObject({ from: expect.any(String), to: expect.any(String) })
    }
  })
})

describe('hace', () => {
  it('resta días sobre una base dada', () => {
    expect(ymd(hace(1, new Date(2026, 2, 1)))).toBe('2026-02-28')
  })

  it('no muta la base', () => {
    const base = new Date(2026, 8, 3)
    hace(5, base)
    expect(ymd(base)).toBe('2026-09-03')
  })
})

describe('fmtRango', () => {
  /* No se afirma el formato exacto: el locale se renderiza distinto en node y
     en el navegador, y esa prueba fallaría por donde corre, no por el código. */
  it('un solo día no se repite ni lleva separador', () => {
    const t = fmtRango('2026-09-03', '2026-09-03')
    expect(t).toContain('03')
    expect(t).not.toContain('–')
  })

  it('un rango se muestra con guion', () => {
    expect(fmtRango('2026-09-01', '2026-09-03')).toContain('–')
  })

  it.each([[''], [null], ['basura']])('sin fechas válidas (%s) devuelve vacío', (v) => {
    expect(fmtRango(v, v)).toBe('')
  })
})
