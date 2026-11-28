import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* La PLACA mensual: las reglas puras. Ver CLAUDE.md → Placa mensual. */
const require = createRequire(import.meta.url)
const { ofrecePlaca, mesCompleto, unDia, textoPeriodo, dietasPorDia } = require('./placa')

describe('qué unidades entregan placa', () => {
  const c = (type, comanda_mode = 'simple', uses_census = 0) => ({ type, comanda_mode, uses_census })

  it('las duales y las Demo Simple (hospital simple sin censo)', () => {
    expect(ofrecePlaca(c('comedor,hospital'))).toBe(true)
    expect(ofrecePlaca(c('hospital'))).toBe(true)
  })

  it('🚨 Demo Company C, comedor solo, retail y una unidad desconocida NO', () => {
    expect(ofrecePlaca(c('hospital', 'detailed', 1))).toBe(false)
    expect(ofrecePlaca(c('comedor'))).toBe(false)
    expect(ofrecePlaca(c('retail'))).toBe(false)
    expect(ofrecePlaca(null)).toBe(false)
  })
})

describe('el mes de la placa', () => {
  it('trae de qué día a qué día y cuántos días tiene', () => {
    expect(mesCompleto('2026-10')).toMatchObject({ anio: 2026, mes: 10, dias: 31, nombre: 'OCTUBRE', from: '2026-10-01', to: '2026-10-31' })
    expect(mesCompleto('2026-04').dias).toBe(30)
  })

  it('febrero: 28 días, y 29 en año bisiesto', () => {
    expect(mesCompleto('2026-02').dias).toBe(28)
    expect(mesCompleto('2028-02')).toMatchObject({ dias: 29, to: '2028-02-29' })
  })

  it('🚨 es ESTRICTO: lo que no es un mes real no se adivina (la placa se firma)', () => {
    for (const malo of ['2026-13', '2026-00', 'octubre', '2026', '', null, undefined, '2026-1', '26-10'])
      expect(() => mesCompleto(malo), String(malo)).toThrow(/mes de la placa/)
  })

  it('el encabezado dice «01 AL 31 DE OCTUBRE DE 2026»', () => {
    expect(textoPeriodo(mesCompleto('2026-10'))).toBe('01 AL 31 DE OCTUBRE DE 2026')
    expect(textoPeriodo(mesCompleto('2026-02'))).toBe('01 AL 28 DE FEBRERO DE 2026')
  })
})

describe('el día del Reporte Detallado', () => {
  it('un día es un periodo de un solo día (de y hasta el mismo)', () => {
    expect(unDia('2026-10-12')).toMatchObject({ anio: 2026, mes: 10, dias: 1, from: '2026-10-12', to: '2026-10-12', fechas: ['2026-10-12'] })
  })
  it('🚨 es ESTRICTO: una fecha que no existe o mal escrita no se adivina', () => {
    for (const mala of ['2026-02-30', '2026-13-01', '2026-10', '12/10/2026', '', null, undefined]) {
      expect(() => unDia(mala), String(mala)).toThrow(/día del reporte/)
    }
    expect(() => unDia('2026-02-30')).toThrow(expect.objectContaining({ status: 400 }))
  })
  it('acepta el 29 de febrero de un año bisiesto y no el de uno común', () => {
    expect(unDia('2028-02-29').from).toBe('2028-02-29')
    expect(() => unDia('2026-02-29')).toThrow()
  })
})

describe('dietas por día', () => {
  const oct = mesCompleto('2026-10')

  it('suma los cobros del Scanner y las comandas del hospital de cada día', () => {
    const dias = dietasPorDia({
      compras:  [{ dia: '2026-10-12', n: 1 }, { dia: '2026-10-15', n: 2 }],
      comandas: [{ dia: '2026-10-12', n: 1 }, { dia: '2026-10-16', n: 30 }],
    }, oct)
    expect(dias).toHaveLength(31)
    expect(dias[11]).toBe(2)       // 12 de octubre: 1 cobro + 1 comanda
    expect(dias[14]).toBe(2)
    expect(dias[15]).toBe(30)
    expect(dias[0]).toBe(0)        // un día sin nada es 0
  })

  it('un vale con fecha futura cuenta en el día (y el mes) que le toca', () => {
    expect(dietasPorDia({ comandas: [{ dia: '2026-10-25', n: 20 }] }, oct)[24]).toBe(20)
  })

  it('🚨 lo que cae fuera del mes se ignora (no se cuela a otro mes ni a otro día)', () => {
    const dias = dietasPorDia({ comandas: [
      { dia: '2026-09-30', n: 9 }, { dia: '2026-11-01', n: 9 }, { dia: '2026-10-00', n: 9 }, { dia: '2026-10-32', n: 9 },
    ] }, oct)
    expect(dias.reduce((s, n) => s + n, 0)).toBe(0)
  })

  it('un mes de 30 días trae 30 lugares; febrero, 28', () => {
    expect(dietasPorDia({}, mesCompleto('2026-04'))).toHaveLength(30)
    expect(dietasPorDia({}, mesCompleto('2026-02'))).toHaveLength(28)
  })

  it('las raciones de una comanda por cantidad (foráneos, colaciones) cuentan completas, no como 1', () => {
    // el repositorio ya trae SUM(COALESCE(bulk_qty,1)): aquí solo se suma lo que llega
    expect(dietasPorDia({ comandas: [{ dia: '2026-10-17', n: 19 }] }, oct)[16]).toBe(19)
  })
})
