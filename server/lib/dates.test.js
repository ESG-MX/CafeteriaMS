import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { toYmd, todayInTz, weekStartInTz } = require('./dates.js')

afterEach(() => vi.useRealTimers())

describe('toYmd', () => {
  it('convierte el objeto Date que entrega mssql (no "Sat Jul 25")', () => {
    expect(toYmd(new Date('2026-07-25T00:00:00.000Z'))).toBe('2026-07-25')
  })
  it('acepta texto ya en ISO', () => {
    expect(toYmd('2026-07-25T00:00:00.000Z')).toBe('2026-07-25')
    expect(toYmd('2026-07-25')).toBe('2026-07-25')
  })
  it('tolera null/undefined', () => {
    expect(toYmd(null)).toBe('')
    expect(toYmd(undefined)).toBe('')
  })
})

describe('todayInTz — el día de la UNIDAD, no el del servidor', () => {
  it('a las 19:00 locales sigue siendo el mismo día (aunque en UTC ya cambió)', () => {
    vi.useFakeTimers()
    // 2026-07-25 19:00 en UTC-6 = 2026-07-26 01:00 UTC
    vi.setSystemTime(new Date('2026-07-26T01:00:00Z'))
    expect(todayInTz(-6)).toBe('2026-07-25')   // correcto
    expect(toYmd(new Date())).toBe('2026-07-26') // lo que hacía antes (UTC)
  })
  it('a las 08:00 locales coincide con UTC', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-07-25T14:00:00Z'))
    expect(todayInTz(-6)).toBe('2026-07-25')
  })
})

describe('weekStartInTz — la semana arranca el lunes local', () => {
  const casos = [
    ['2026-07-27T14:00:00Z', '2026-07-27'], // lunes  → él mismo
    ['2026-07-29T14:00:00Z', '2026-07-27'], // miércoles
    ['2026-08-02T14:00:00Z', '2026-07-27'], // domingo → lunes anterior
  ]
  for (const [ahora, esperado] of casos) {
    it(`${ahora.slice(0,10)} → ${esperado}`, () => {
      vi.useFakeTimers(); vi.setSystemTime(new Date(ahora))
      expect(weekStartInTz(-6)).toBe(esperado)
    })
  }
  it('un lunes a las 00:30 locales NO cuenta como la semana anterior', () => {
    vi.useFakeTimers()
    // lunes 2026-07-27 00:30 en UTC-6 = domingo 2026-07-27 06:30 UTC
    vi.setSystemTime(new Date('2026-07-27T06:30:00Z'))
    expect(weekStartInTz(-6)).toBe('2026-07-27')
  })
})
