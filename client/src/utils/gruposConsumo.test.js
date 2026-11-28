import { describe, it, expect } from 'vitest'
import {
  GRUPOS_CONSUMO, opcionesDeGrupo, grupoEfectivo, usaGrupos, cambiosPendientes, faltaHoraInicio,
  etiquetaDeGrupo, indiceDeGrupo,
} from './gruposConsumo'

const S = (id, grupo = null) => ({ service_type_id: id, service_name: `S${id}`, consumption_group: grupo })

describe('opcionesDeGrupo', () => {
  it('ofrece la lista fija', () => {
    expect(opcionesDeGrupo([])).toEqual([...GRUPOS_CONSUMO])
  })

  // Un valor heredado (tecleado antes del menú) no debe desaparecer ni perderse al guardar
  it('conserva un grupo guardado que no está en la lista, sin repetirlo', () => {
    const r = opcionesDeGrupo([S(1, 'Almuerzo'), S(2, 'almuerzo'), S(3, 'cena')])
    expect(r).toEqual([...GRUPOS_CONSUMO, 'almuerzo'])
  })
})

describe('etiquetaDeGrupo', () => {
  it('muestra «Cena» pero no cambia lo que se guarda', () => {
    expect(etiquetaDeGrupo('cena')).toBe('Cena')
    expect(etiquetaDeGrupo(' DESAYUNO ')).toBe('Desayuno')
    expect(etiquetaDeGrupo('')).toBe('')
    expect(etiquetaDeGrupo(null)).toBe('')
    expect(opcionesDeGrupo([])).toEqual(['desayuno', 'comida', 'cena'])   // el valor sigue en minúsculas
  })
})

describe('indiceDeGrupo (color estable)', () => {
  it('sin grupo es -1', () => {
    expect(indiceDeGrupo('', [])).toBe(-1)
    expect(indiceDeGrupo(null, [])).toBe(-1)
  })

  it('el mismo grupo da el mismo índice sin importar mayúsculas ni el orden de las filas', () => {
    const a = [S(1, 'cena'), S(2, 'comida')]
    const b = [S(2, 'comida'), S(1, 'cena')]
    expect(indiceDeGrupo('Cena', a)).toBe(indiceDeGrupo('cena', b))
    expect(indiceDeGrupo('cena', a)).toBe(2)
  })

  it('dos grupos distintos no comparten índice, y uno heredado va después de la lista', () => {
    const c = [S(1, 'cena'), S(2, 'almuerzo')]
    expect(indiceDeGrupo('cena', c)).not.toBe(indiceDeGrupo('almuerzo', c))
    expect(indiceDeGrupo('almuerzo', c)).toBe(GRUPOS_CONSUMO.length)
  })
})

describe('grupoEfectivo', () => {
  it('sin borrador es lo guardado', () => {
    expect(grupoEfectivo(S(1, 'cena'), {})).toBe('cena')
    expect(grupoEfectivo(S(1), {})).toBe('')
  })

  it('el borrador gana, y «sin grupo» ("") también es un valor', () => {
    expect(grupoEfectivo(S(1, 'cena'), { 1: 'comida' })).toBe('comida')
    expect(grupoEfectivo(S(1, 'cena'), { 1: '' })).toBe('')
  })

  it('el borrador de OTRO servicio no se mezcla', () => {
    expect(grupoEfectivo(S(1, 'cena'), { 2: '' })).toBe('cena')
  })
})

describe('usaGrupos', () => {
  it('cuenta lo aún no guardado: así grupo y hora se guardan juntos', () => {
    expect(usaGrupos([S(1), S(2)], {})).toBe(false)
    expect(usaGrupos([S(1), S(2)], { 1: 'cena' })).toBe(true)
  })

  it('quitar el último grupo en el borrador lo deja sin grupos', () => {
    expect(usaGrupos([S(1, 'cena')], { 1: '' })).toBe(false)
  })
})

describe('cambiosPendientes', () => {
  const base = { contratados: [S(25), S(26), S(24)], corte: 0 }

  it('sin borrador no hay nada que guardar', () => {
    expect(cambiosPendientes({ ...base })).toEqual({ grupos: [], corte: null, total: 0 })
  })

  it('solo lo que CAMBIÓ: no reescribe servicios que nadie tocó', () => {
    const r = cambiosPendientes({ ...base, borrador: { 25: 'cena', 26: 'cena' } })
    expect(r.grupos).toEqual([
      { service_type_id: 25, grupo: 'cena' }, { service_type_id: 26, grupo: 'cena' }])
    expect(r.total).toBe(2)
  })

  it('volver a lo guardado cancela el cambio', () => {
    const c = { contratados: [S(25, 'cena')], corte: 7 }
    expect(cambiosPendientes({ ...c, borrador: { 25: 'cena' }, borradorCorte: 7 }).total).toBe(0)
  })

  it('quitar un grupo es un cambio (grupo "")', () => {
    const r = cambiosPendientes({ contratados: [S(25, 'cena')], corte: 7, borrador: { 25: '' } })
    expect(r.grupos).toEqual([{ service_type_id: 25, grupo: '' }])
  })

  it('la hora cuenta como un cambio más, y solo si difiere de la guardada', () => {
    const r = cambiosPendientes({ ...base, borrador: { 25: 'cena' }, borradorCorte: 7 })
    expect(r).toMatchObject({ corte: 7, total: 2 })
    expect(cambiosPendientes({ ...base, borradorCorte: 0 }).corte).toBeNull()
  })

  // 0 es una hora válida (medianoche): no debe leerse como «sin cambio»
  it('cambiar la hora A 0 también se guarda', () => {
    expect(cambiosPendientes({ ...base, corte: 7, borradorCorte: 0 }))
      .toMatchObject({ corte: 0, total: 1 })
  })
})

describe('faltaHoraInicio', () => {
  const c = [S(25, 'cena'), S(26, 'cena')]

  it('con grupos y hora 00:00 avisa', () => {
    expect(faltaHoraInicio({ contratados: c, borrador: {}, corte: 0 })).toBe(true)
  })

  it('no avisa con una hora puesta, ni sin grupos', () => {
    expect(faltaHoraInicio({ contratados: c, borrador: {}, corte: 7 })).toBe(false)
    expect(faltaHoraInicio({ contratados: [S(1)], borrador: {}, corte: 0 })).toBe(false)
  })

  it('juzga con la hora del borrador, no con la guardada', () => {
    expect(faltaHoraInicio({ contratados: c, borrador: {}, corte: 0, borradorCorte: 7 })).toBe(false)
    expect(faltaHoraInicio({ contratados: c, borrador: {}, corte: 7, borradorCorte: 0 })).toBe(true)
  })
})
