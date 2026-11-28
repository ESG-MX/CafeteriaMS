import { describe, it, expect, vi, afterEach } from 'vitest'
import { weekRange, weeksOfMonth, ymdLocal } from './semana'

/* La semana define un PERIODO DE FACTURACIÓN: si el corte se mueve un día, un
   servicio cae en la semana equivocada y el cliente objeta el documento.
   Referencia: 2026-08-07 es viernes; su semana va del lunes 3 al domingo 9. */

afterEach(() => vi.useRealTimers())

describe('semana lunes a domingo', () => {
  it.each([
    ['2026-08-03', 'lunes'],
    ['2026-08-05', 'miércoles'],
    ['2026-08-07', 'viernes'],
    ['2026-08-09', 'domingo'],
  ])('cualquier día (%s, %s) da la misma semana', (dia) => {
    expect(weekRange(dia)).toEqual({ from: '2026-08-03', to: '2026-08-09' })
  })

  // El domingo es el FIN de su semana, no el inicio de la siguiente. Es el error
  // clásico de getDay(), donde 0 = domingo.
  it('el domingo cierra su semana, no abre la siguiente', () => {
    expect(weekRange('2026-08-09').from).toBe('2026-08-03')
    expect(weekRange('2026-08-10').from).toBe('2026-08-10')   // el lunes siguiente
  })

  it('el offset mueve semanas completas', () => {
    expect(weekRange('2026-08-07', -1)).toEqual({ from: '2026-07-27', to: '2026-08-02' })
    expect(weekRange('2026-08-07',  1)).toEqual({ from: '2026-08-10', to: '2026-08-16' })
  })

  it('cruza el cambio de mes sin partirse', () => {
    expect(weekRange('2026-07-30')).toEqual({ from: '2026-07-27', to: '2026-08-02' })
  })

  it('cruza el cambio de año', () => {
    expect(weekRange('2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' })
  })

  it('sin fecha usa hoy', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 7, 12))   // viernes 7 de agosto, hora local
    expect(weekRange()).toEqual({ from: '2026-08-03', to: '2026-08-09' })
  })

  it('una fecha con formato inválido cae en hoy, no en Invalid Date', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 7, 12))
    expect(weekRange('ayer')).toEqual({ from: '2026-08-03', to: '2026-08-09' })
    expect(weekRange('')).toEqual({ from: '2026-08-03', to: '2026-08-09' })
  })

  /* 🚨 toISOString() daría UTC: a las 19:00 en México (UTC-6) ya es el día
     siguiente, y la semana se recorrería entera. */
  it('usa la fecha LOCAL, no UTC', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 7, 9, 23, 30))   // domingo 9, 23:30 local
    expect(weekRange().to).toBe('2026-08-09')        // sigue siendo su semana
  })

  it('ymdLocal no recorre el día por zona horaria', () => {
    expect(ymdLocal(new Date(2026, 0, 1, 23, 59))).toBe('2026-01-01')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   SEMANAS DEL MES (recortadas).

   El cliente CONCILIA semanal y FACTURA mensual. Si las semanas no se recortan
   al mes, la del 27-jul→2-ago mete dos días de agosto en un documento de julio
   y esos servicios quedan en dos periodos. La prueba que más importa es la de
   cobertura exacta: sin ella, la diferencia aparece meses después.
───────────────────────────────────────────────────────────────────────── */
describe('semanas del mes, recortadas', () => {
  // Agosto 2026: el 1 cae sábado y el 31 lunes → se recortan los dos extremos.
  it('recorta la primera y la última semana', () => {
    const s = weeksOfMonth(2026, 8)
    expect(s[0]).toMatchObject({ from: '2026-08-01', to: '2026-08-02', parcial: true })
    expect(s.at(-1)).toMatchObject({ from: '2026-08-31', to: '2026-08-31', parcial: true })
  })

  it('las semanas de en medio quedan completas', () => {
    const s = weeksOfMonth(2026, 8)
    expect(s[1]).toMatchObject({ from: '2026-08-03', to: '2026-08-09', parcial: false })
    expect(s[2]).toMatchObject({ from: '2026-08-10', to: '2026-08-16', parcial: false })
  })

  /* 🚨 LA prueba: las semanas cubren el mes completo, sin huecos ni traslapes.
     Si esto falla, la suma de las conciliaciones no da el reporte mensual. */
  it.each([[2026, 8], [2026, 2], [2026, 12], [2027, 1], [2028, 2]])(
    'cubren %i-%i sin huecos ni traslapes', (año, mes) => {
      const s = weeksOfMonth(año, mes)
      const ultimo = new Date(año, mes, 0).getDate()
      expect(s[0].from).toBe(`${año}-${String(mes).padStart(2, '0')}-01`)
      expect(s.at(-1).to).toBe(`${año}-${String(mes).padStart(2, '0')}-${String(ultimo).padStart(2, '0')}`)
      // cada semana arranca justo al día siguiente del cierre de la anterior
      for (let i = 1; i < s.length; i++) {
        const sig = new Date(s[i - 1].to + 'T00:00:00')
        sig.setDate(sig.getDate() + 1)
        expect(s[i].from).toBe(ymdLocal(sig))
      }
      // y la suma de días es exactamente la del mes
      const dias = s.reduce((n, w) =>
        n + (new Date(w.to + 'T00:00:00') - new Date(w.from + 'T00:00:00')) / 86400000 + 1, 0)
      expect(dias).toBe(ultimo)
    })

  it('un mes que empieza en lunes no recorta la primera', () => {
    const s = weeksOfMonth(2026, 6)     // 1 de junio de 2026 es lunes
    expect(s[0]).toMatchObject({ from: '2026-06-01', to: '2026-06-07', parcial: false })
  })

  it('febrero bisiesto llega hasta el 29', () => {
    expect(weeksOfMonth(2028, 2).at(-1).to).toBe('2028-02-29')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   MODO 'mes' — bloques 1-7 / 8-14 / 15-21 / 22-fin (formato de Demo Company C).

   Verificado contra su conciliación real de junio 2026 (columnas de subtotal
   I, Q, Y y AJ): son CUATRO bloques y el último absorbe el resto del mes.
───────────────────────────────────────────────────────────────────────── */
describe("semanas en modo 'mes'", () => {
  it('junio 2026 da los 4 bloques del documento real', () => {
    expect(weeksOfMonth(2026, 6, 'mes')).toEqual([
      { n: 1, from: '2026-06-01', to: '2026-06-07', parcial: false },
      { n: 2, from: '2026-06-08', to: '2026-06-14', parcial: false },
      { n: 3, from: '2026-06-15', to: '2026-06-21', parcial: false },
      { n: 4, from: '2026-06-22', to: '2026-06-30', parcial: true },   // 9 días
    ])
  })

  /* 🚨 La diferencia con el modo 'lunes': ahí junio daría CINCO bloques
     (…22-28 y 29-30). El documento del cliente tiene cuatro. */
  it('no parte el final del mes en una quinta semana corta', () => {
    expect(weeksOfMonth(2026, 6, 'mes')).toHaveLength(4)
    expect(weeksOfMonth(2026, 6, 'lunes').length).toBeGreaterThan(4)
  })

  it('un mes de 31 días cierra el último bloque el 31', () => {
    const s = weeksOfMonth(2026, 8, 'mes')
    expect(s).toHaveLength(4)
    expect(s.at(-1)).toMatchObject({ from: '2026-08-22', to: '2026-08-31', parcial: true })
  })

  // Febrero de 28 días: 22-28 son exactamente 7, así que NO es parcial.
  it('febrero de 28 días cierra con un bloque completo', () => {
    const s = weeksOfMonth(2026, 2, 'mes')
    expect(s).toHaveLength(4)
    expect(s.at(-1)).toMatchObject({ from: '2026-02-22', to: '2026-02-28', parcial: false })
  })

  it('febrero bisiesto llega al 29', () => {
    expect(weeksOfMonth(2028, 2, 'mes').at(-1).to).toBe('2028-02-29')
  })

  // Misma garantía que el modo 'lunes': la suma de semanas ES el mes.
  it.each([[2026, 1], [2026, 2], [2026, 6], [2026, 8], [2028, 2]])(
    'cubre %i-%i sin huecos ni traslapes', (año, mes) => {
      const s = weeksOfMonth(año, mes, 'mes')
      const dias = new Date(año, mes, 0).getDate()
      expect(s[0].from.slice(-2)).toBe('01')
      expect(s.at(-1).to.slice(-2)).toBe(String(dias).padStart(2, '0'))
      for (let i = 1; i < s.length; i++) {
        const sig = new Date(s[i - 1].to + 'T00:00:00')
        sig.setDate(sig.getDate() + 1)
        expect(s[i].from).toBe(ymdLocal(sig))
      }
      const total = s.reduce((n, w) =>
        n + (new Date(w.to + 'T00:00:00') - new Date(w.from + 'T00:00:00')) / 86400000 + 1, 0)
      expect(total).toBe(dias)
    })

  it('un modo desconocido cae en lunes a domingo, no truena', () => {
    expect(weeksOfMonth(2026, 6, 'inventado')).toEqual(weeksOfMonth(2026, 6))
  })
})
