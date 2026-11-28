import { describe, it, expect } from 'vitest'
import {
  esVistaReducida, tieneAvanzadas, faltaServicioBase, textoCargoAutomatico,
  esHuerfano, limpiarHuerfanos,
  TEXTO_CARGO_CENSO, TEXTO_CARGO_PISO,
} from './facturacion'
import { normalizarUnidad } from './unidad'

/* ─────────────────────────────────────────────────────────────────────────
   Configuración → Facturación: qué se muestra según la unidad.

   Lo que protegen estas pruebas: que Demo Company C (detallado) NO cambie, que el
   formato simple vea la pantalla corta, y que nunca quede una opción cobrando
   sin que nadie pueda verla.
───────────────────────────────────────────────────────────────────────── */

describe('esVistaReducida — la regla es el FORMATO de la unidad', () => {
  it('simple → vista reducida', () => expect(esVistaReducida({ modoComanda: 'simple' })).toBe(true))

  it('🚨 detallado (Demo Company C) → completa, como siempre', () => {
    expect(esVistaReducida({ modoComanda: 'detailed' })).toBe(false)
  })

  it('sin formato guardado se trata como simple (es el default de la base)', () => {
    expect(esVistaReducida({})).toBe(true)
    expect(esVistaReducida({ modoComanda: null })).toBe(true)
    expect(esVistaReducida(null)).toBe(true)
    expect(esVistaReducida(undefined)).toBe(true)
  })

  it('no depende de si es dual ni de si lleva censo', () => {
    expect(esVistaReducida({ modoComanda: 'simple', esHospital: true, usaCenso: true })).toBe(true)
    expect(esVistaReducida({ modoComanda: 'detailed', usaCenso: false })).toBe(false)
  })

  it('lee el campo que ya normaliza utils/unidad.js (cableado)', () => {
    const fila = (comanda_mode) => normalizarUnidad({ id: 1, type: 'comedor,hospital', comanda_mode })
    expect(esVistaReducida(fila('simple'))).toBe(true)
    expect(esVistaReducida(fila('detailed'))).toBe(false)
    expect(esVistaReducida(fila(undefined))).toBe(true)
  })
})

describe('tieneAvanzadas — que nada cobre sin verse', () => {
  const vacia = { charge_colacion_service: '', charge_double_areas: [], charge_bulk_map: {}, charge_extras_map: {} }

  it('sin nada configurado → false', () => {
    expect(tieneAvanzadas(vacia)).toBe(false)
    expect(tieneAvanzadas({})).toBe(false)
    expect(tieneAvanzadas(null)).toBe(false)
  })

  it('servicio de colaciones', () => {
    expect(tieneAvanzadas({ ...vacia, charge_colacion_service: 'Colación' })).toBe(true)
  })

  it('áreas siempre dobles', () => {
    expect(tieneAvanzadas({ ...vacia, charge_double_areas: ['UMAE'] })).toBe(true)
  })

  it('servicios por cantidad', () => {
    expect(tieneAvanzadas({ ...vacia, charge_bulk_map: { Hermanos: 'Servicio de Alimentos' } })).toBe(true)
  })

  it('extras de porción doble', () => {
    expect(tieneAvanzadas({ ...vacia, charge_extras_map: { proteina: 'Porción Doble' } })).toBe(true)
  })

  it('una entrada VACÍA del mapa ("— No cobra —") no cuenta', () => {
    expect(tieneAvanzadas({ ...vacia, charge_bulk_map: { Hermanos: '', Residentes: '  ' } })).toBe(false)
    expect(tieneAvanzadas({ ...vacia, charge_extras_map: { proteina: '' } })).toBe(false)
  })

  it('un mapa corrupto no truena', () => {
    expect(tieneAvanzadas({ ...vacia, charge_bulk_map: 'basura', charge_extras_map: null })).toBe(false)
  })
})

describe('faltaServicioBase — el olvido más caro del alta', () => {
  it('cargo encendido y sin servicio base → avisa', () => {
    expect(faltaServicioBase({ auto_charge: true, charge_base_service: '' })).toBe(true)
    expect(faltaServicioBase({ auto_charge: true, charge_base_service: '   ' })).toBe(true)
    expect(faltaServicioBase({ auto_charge: true })).toBe(true)
    expect(faltaServicioBase({ auto_charge: true, charge_base_service: null })).toBe(true)
  })

  it('con servicio base no avisa', () => {
    expect(faltaServicioBase({ auto_charge: true, charge_base_service: 'Comida' })).toBe(false)
  })

  it('con el cargo apagado no avisa: no hay nada que se esté dejando de cobrar', () => {
    expect(faltaServicioBase({ auto_charge: false, charge_base_service: '' })).toBe(false)
    expect(faltaServicioBase({})).toBe(false)
    expect(faltaServicioBase(null)).toBe(false)
  })
})

describe('servicios que ya no existen en el catálogo (se guardan por NOMBRE)', () => {
  const catalogo = [{ service_name: 'Comida' }, { service_name: 'Cena' }]

  it('un nombre que SÍ está en el catálogo no es huérfano', () => {
    expect(esHuerfano('Comida', catalogo)).toBe('')
  })

  it('🚨 un nombre que ya no está (se renombró) devuelve ese nombre', () => {
    expect(esHuerfano('Desayunito', catalogo)).toBe('Desayunito')
    expect(esHuerfano('  Desayunito  ', catalogo)).toBe('Desayunito')
  })

  it('vacío no es huérfano: es «ninguno», que es otro caso', () => {
    for (const v of ['', '   ', null, undefined]) expect(esHuerfano(v, catalogo)).toBe('')
  })

  it('con un catálogo vacío o inválido todo nombre es huérfano (nada lo respalda)', () => {
    expect(esHuerfano('Comida', [])).toBe('Comida')
    expect(esHuerfano('Comida', undefined)).toBe('Comida')
    expect(esHuerfano('Comida', null)).toBe('Comida')
  })

})

describe('limpiarHuerfanos — la pantalla ofrece solo lo que existe hoy', () => {
  const catalogo = [{ service_name: 'Comida' }]
  const cfg = (extra = {}) => ({
    auto_charge: true, charge_base_service: 'Comida', charge_colacion_service: '',
    charge_double_areas: ['UMAE'], charge_bulk_map: {}, charge_extras_map: {}, week_mode: 'lunes', ...extra,
  })

  it('🚨 un servicio base que ya no existe se QUITA y se avisa cuál era', () => {
    const r = limpiarHuerfanos(cfg({ charge_base_service: 'Desayunito' }), catalogo)
    expect(r.cfg.charge_base_service).toBe('')
    expect(r.quitados.base).toBe('Desayunito')
  })

  it('un servicio que sí existe se conserva y no se reporta nada', () => {
    const r = limpiarHuerfanos(cfg(), catalogo)
    expect(r.cfg.charge_base_service).toBe('Comida')
    expect(r.quitados).toEqual({ base: '', otros: [] })
  })

  it('también limpia colaciones, servicios por cantidad y extras', () => {
    const r = limpiarHuerfanos(cfg({
      charge_colacion_service: 'Colación vieja',
      charge_bulk_map: { Hermanos: 'Comida', Residentes: 'Residente viejo' },
      charge_extras_map: { proteina: 'Porción vieja', fruta: '' },
    }), catalogo)
    expect(r.cfg.charge_colacion_service).toBe('')
    expect(r.cfg.charge_bulk_map).toEqual({ Hermanos: 'Comida', Residentes: '' })
    expect(r.cfg.charge_extras_map).toEqual({ proteina: '', fruta: '' })
    expect(r.quitados.otros.sort()).toEqual(['Colación vieja', 'Porción vieja', 'Residente viejo'])
  })

  it('un mismo nombre viejo en varios lugares se reporta una sola vez', () => {
    const r = limpiarHuerfanos(cfg({
      charge_colacion_service: 'Viejo', charge_bulk_map: { Hermanos: 'Viejo' },
    }), catalogo)
    expect(r.quitados.otros).toEqual(['Viejo'])
  })

  it('no toca lo que no es un servicio (áreas dobles, semanas, cargo encendido)', () => {
    const r = limpiarHuerfanos(cfg({ charge_base_service: 'Desayunito' }), catalogo)
    expect(r.cfg.charge_double_areas).toEqual(['UMAE'])
    expect(r.cfg.week_mode).toBe('lunes')
    expect(r.cfg.auto_charge).toBe(true)
  })

  it('no modifica el objeto original', () => {
    const original = cfg({ charge_base_service: 'Desayunito', charge_bulk_map: { Hermanos: 'Viejo' } })
    limpiarHuerfanos(original, catalogo)
    expect(original.charge_base_service).toBe('Desayunito')
    expect(original.charge_bulk_map).toEqual({ Hermanos: 'Viejo' })
  })

  it('un mapa corrupto o ausente no truena', () => {
    const r = limpiarHuerfanos(cfg({ charge_bulk_map: 'basura', charge_extras_map: null }), catalogo)
    expect(r.cfg.charge_bulk_map).toEqual({})
    expect(r.cfg.charge_extras_map).toEqual({})
  })

  it('sin configuración no truena', () => {
    expect(limpiarHuerfanos(null, catalogo).quitados).toEqual({ base: '', otros: [] })
  })

  it('con el catálogo vacío todo nombre guardado es huérfano', () => {
    expect(limpiarHuerfanos(cfg(), []).quitados.base).toBe('Comida')
  })
})

describe('textoCargoAutomatico', () => {
  it('formato simple habla de piso y del ADC; el detallado conserva el texto de Demo Company C', () => {
    expect(textoCargoAutomatico(true)).toBe(TEXTO_CARGO_PISO)
    expect(textoCargoAutomatico(false)).toBe(TEXTO_CARGO_CENSO)
  })

  it('el de piso no menciona el censo', () => {
    expect(TEXTO_CARGO_PISO).not.toMatch(/censo/i)
    expect(TEXTO_CARGO_PISO).toMatch(/piso/i)
  })

  it('🚨 el texto de Demo Company C no cambió', () => {
    expect(TEXTO_CARGO_CENSO).toBe(
      'Al confirmar la revisión del censo, cada comanda nace con su servicio. Cocina lo puede cambiar después (ej. a Dieta Especial).')
  })
})
