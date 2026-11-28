import { describe, it, expect } from 'vitest'
import { tarjetasReasignadas, esUnidadDual, ofreceIdLector, tieneTerminalExterna } from './empleados.js'

/* «ID Biométrico»: duales siempre; comedor solo si tiene la terminal externa encendida. */
describe('ofreceIdLector', () => {
  const ext = (enabled) => [{ key: 'employee_number', enabled: 1 }, { key: 'external_device', enabled }]

  it('comedor con terminal externa encendida: sí (Demo Company D, Demo Company B)', () => {
    expect(ofreceIdLector('comedor', ext(1))).toBe(true)
  })
  it('comedor sin terminal externa, o sin saber aún los métodos: no', () => {
    expect(ofreceIdLector('comedor', ext(0))).toBe(false)
    expect(ofreceIdLector('comedor', null)).toBe(false)
    expect(ofreceIdLector('comedor', [])).toBe(false)
  })
  it('dual: sí, con o sin métodos (comportamiento previo)', () => {
    expect(ofreceIdLector('comedor,hospital', null)).toBe(true)
    expect(ofreceIdLector('comedor,hospital', ext(0))).toBe(true)
  })
  it('hospital solo, retail y sin tipo: no, aunque el método estuviera encendido', () => {
    for (const t of ['hospital', 'retail', undefined, null, '']) expect(ofreceIdLector(t, ext(1)), String(t)).toBe(false)
  })
  it('tieneTerminalExterna tolera basura', () => {
    expect(tieneTerminalExterna(undefined)).toBe(false)
    expect(tieneTerminalExterna([null, {}])).toBe(false)
  })
})

/* El campo «ID Biométrico» del modal de empleado solo existe en unidades DUALES. */
describe('esUnidadDual', () => {
  it('solo comedor + hospital', () => {
    expect(esUnidadDual('comedor,hospital')).toBe(true)
    expect(esUnidadDual('hospital,comedor')).toBe(true)   // tolerante al orden, como modulosDe
  })

  it('comedor solo, hospital solo y retail no', () => {
    for (const t of ['comedor', 'hospital', 'retail']) expect(esUnidadDual(t), t).toBe(false)
  })

  it('sin tipo (empresa aún no elegida) NO se muestra: un default mostraría el campo a quien no le toca', () => {
    for (const t of [undefined, null, '']) expect(esUnidadDual(t), String(t)).toBe(false)
  })
})

/* Dos filas con el mismo número se leen como un duplicado y alguien pide
   borrar la inactiva — que sostiene los consumos ya facturados de esa persona.
   Ver el correo de Nutrición, ago-2026. */

const activo   = (n, name) => ({ employee_number: n, name, active: 1 })
const inactivo = (n, name) => ({ employee_number: n, name, active: 0 })

describe('tarjetas reasignadas', () => {
  it('detecta el número con titular activo y anterior', () => {
    const r = tarjetasReasignadas([
      activo('40000008', 'Castro Muñoz Fernando'),
      inactivo('40000008', 'CINTHIA GARCIA'),
    ])
    expect([...r]).toEqual(['40000008'])
  })

  // Un inactivo cuyo número nadie heredó NO es una tarjeta reasignada: es
  // simplemente alguien que se fue.
  it('un inactivo sin relevo no cuenta', () => {
    expect(tarjetasReasignadas([inactivo('50000001', 'Alguien')]).size).toBe(0)
  })

  it('un activo solo tampoco', () => {
    expect(tarjetasReasignadas([activo('50000001', 'Alguien')]).size).toBe(0)
  })

  /* El número llega como texto de la lista y como número del Excel: comparar
     sin normalizar dejaría el duplicado sin marcar, que es el caso a evitar. */
  it('casa aunque uno venga como número y otro como texto', () => {
    const r = tarjetasReasignadas([
      { employee_number: 40000008, active: 1 },
      { employee_number: ' 40000008 ', active: 0 },
    ])
    expect([...r]).toEqual(['40000008'])
  })

  it('ignora las filas sin número', () => {
    expect(tarjetasReasignadas([
      { employee_number: '', active: 1 }, { employee_number: null, active: 0 },
    ]).size).toBe(0)
  })

  it('marca varias tarjetas a la vez', () => {
    const r = tarjetasReasignadas([
      activo('1', 'A'), inactivo('1', 'B'),
      activo('2', 'C'), inactivo('2', 'D'),
      activo('3', 'E'),
    ])
    expect([...r].sort()).toEqual(['1', '2'])
  })

  it('varios titulares anteriores del mismo número dan una sola entrada', () => {
    const r = tarjetasReasignadas([
      activo('9', 'Actual'), inactivo('9', 'Anterior'), inactivo('9', 'Más anterior'),
    ])
    expect([...r]).toEqual(['9'])
  })

  it.each([[null], [undefined], ['texto'], [{}]])('una lista inválida (%s) no truena', (v) => {
    expect(() => tarjetasReasignadas(v)).not.toThrow()
    expect(tarjetasReasignadas(v).size).toBe(0)
  })
})
