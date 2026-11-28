import { describe, it, expect } from 'vitest'
import { gruposDeReportes, pestanasDeReportes, pestanaActivaDeReportes, ofrecePlaca, REPORTES_PLACA } from './reportes'

/* ─────────────────────────────────────────────────────────────────────────
   QUÉ REPORTES SE OFRECEN.

   Antes: `isHospital = tipo === 'hospital'`, `isComedor = tipo === 'comedor'`.
   Una unidad que es comedor Y hospital no era ninguna de las dos, y se quedaba
   sin NINGÚN botón de descarga. Ahora ofrece los grupos de cada módulo.
───────────────────────────────────────────────────────────────────────── */

describe('unidades de un solo módulo: igual que antes', () => {
  it('comedor → solo los de comedor, sin encabezados', () => {
    expect(gruposDeReportes('comedor')).toEqual({ comedor: true, hospital: false, encabezados: false })
  })

  it('hospital → solo los de hospital, sin encabezados', () => {
    expect(gruposDeReportes('hospital')).toEqual({ comedor: false, hospital: true, encabezados: false })
  })

  // Las ventas de retail se descargan desde su propia pantalla.
  it('retail → ninguno', () => {
    expect(gruposDeReportes('retail')).toEqual({ comedor: false, hospital: false, encabezados: false })
  })
})

describe('unidad dual', () => {
  it.each(['comedor,hospital', 'hospital,comedor'])('%s → los de los DOS módulos, con encabezados', (t) => {
    expect(gruposDeReportes(t)).toEqual({ comedor: true, hospital: true, encabezados: true })
  })
})

/* 🚨 NO se cae en comedor: un hospital cuya config no cargó vería los reportes
   de comedor —vacíos en su unidad— y no los suyos. */
describe('sin tipo conocido', () => {
  it.each([[null], [undefined]])('%s → se muestran todos, con encabezados', (t) => {
    expect(gruposDeReportes(t)).toEqual({ comedor: true, hospital: true, encabezados: true })
  })
})

describe('pestañas de Reportes (Placa · Comedor · Hospital)', () => {
  const ids = (t, placa) => pestanasDeReportes(t, placa).map(p => p.id)

  it('con placa va PRIMERA: la pestaña con la que abre la pantalla', () => {
    expect(ids('comedor,hospital', true)).toEqual(['placa', 'comedor', 'hospital'])
    expect(ids('hospital', true)).toEqual(['placa', 'hospital'])   // un Demo Simple
  })

  it('🚨 sin placa NO se ofrece, ni siquiera en una dual (la regla es ofrecePlaca, no el tipo)', () => {
    expect(ids('comedor,hospital')).toEqual(['comedor', 'hospital'])
    expect(ids('comedor')).toEqual(['comedor'])
    expect(ids('hospital')).toEqual(['hospital'])
  })

  it('sin saber la unidad (el operador sin empresa elegida) se ofrecen los dos grupos y NO la placa', () => {
    expect(ids(null, ofrecePlaca(null))).toEqual(['comedor', 'hospital'])
  })

  it('retail no ofrece ninguna', () => {
    expect(ids('retail')).toEqual([])
  })

  it('la pestaña activa es la elegida si existe para la unidad; si no, la primera', () => {
    const dual = pestanasDeReportes('comedor,hospital', true)
    expect(pestanaActivaDeReportes(dual, 'hospital')).toBe('hospital')
    expect(pestanaActivaDeReportes(dual, null)).toBe('placa')       // sin elegir, abre en la Placa
    // se eligió Placa y luego se cambió a una unidad sin placa: cae en la suya
    expect(pestanaActivaDeReportes(pestanasDeReportes('comedor'), 'placa')).toBe('comedor')
    expect(pestanaActivaDeReportes([], 'comedor')).toBeNull()
  })

  it('los dos reportes de la Placa están listos y cada uno sabe qué descargar', () => {
    expect(REPORTES_PLACA.map(r => [r.titulo, r.listo, r.descarga])).toEqual([
      ['Reporte Mensual', true, 'placa'], ['Reporte Detallado del Día', true, 'placa-detallado'],
    ])
  })
})

describe('ofrecePlaca: duales y Demo Simple, nadie más', () => {
  const u = (tipo, modoComanda = 'simple', usaCenso = false) => ({ tipo, modoComanda, usaCenso })

  it('una dual la entrega', () => expect(ofrecePlaca(u('comedor,hospital'))).toBe(true))
  it('un Demo Simple (hospital simple sin censo) la entrega', () => expect(ofrecePlaca(u('hospital'))).toBe(true))
  it('🚨 Demo Company C (detallado con censo) NO', () => expect(ofrecePlaca(u('hospital', 'detailed', true))).toBe(false))
  it('un hospital detallado sin censo, o simple CON censo, tampoco: son configuraciones de Demo Company C', () => {
    expect(ofrecePlaca(u('hospital', 'detailed', false))).toBe(false)
    expect(ofrecePlaca(u('hospital', 'simple', true))).toBe(false)
  })
  it('comedor solo y retail NO', () => {
    expect(ofrecePlaca(u('comedor'))).toBe(false)
    expect(ofrecePlaca(u('retail'))).toBe(false)
  })
  it('mientras no se sabe la unidad (null) NO se adivina', () => {
    expect(ofrecePlaca(null)).toBe(false)
    expect(ofrecePlaca(undefined)).toBe(false)
  })
})
