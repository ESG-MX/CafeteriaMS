import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   VALES de los hospitales de formato simple. docs/BACKLOG.md → U20.

   Un vale = una cabecera (folio + firma de quien autoriza) + N comandas ligadas.
   · PACIENTES (pestaña 1): líneas de (comida, piso, dieta, comentario). UN vale
     abarca desayunos, comidas, cenas y pisos. Cobra el SERVICIO BASE de la unidad ×1.
   · FORÁNEOS (pestaña 2): solo cuántos desayunos, comidas y cenas. Cobra el servicio
     de su comida, por NOMBRE, ×N.
   · SIN «cargo automático»: el vale no usa `auto_charge` ni `planDeCargos`.

   Mismo método que comandas.piso.test.js: createRequire + vi.spyOn sobre los
   repositorios (vi.mock no intercepta los require() internos de un módulo CJS).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const comandasRepo = require('../repositories/comandas.repo')
const repo = require('../repositories/vales.repo')
const svc = require('./vales.service.js')
const { createValePacientes, createValeForaneos, listarDelDia, obtenerFirma } = svc

const HOSPITAL = {
  id: 19, name: 'DEMO SIMPLE REGIONAL', code: 'DEMOE31', type: 'comedor,hospital',
  comanda_mode: 'simple', uses_census: 0, timezone_offset: -6,
  auto_charge: 1, charge_base_service: 'Comida Hospital',
}
const ADC = { role: 'adc', id: 26, username: 'ADC_HOSPITAL' }
const FIRMA = 'data:image/png;base64,AAAA'

const CATALOGO = {
  'Comida Hospital': { name: 'Comida Hospital', price: 159 },
  Desayuno: { name: 'Desayuno', price: 150 },
  Comida:   { name: 'Comida',   price: 160 },
  Cena:     { name: 'Cena',     price: 170 },
}

const linea = (extra = {}) => ({ meal: 'comida', floor: '5', diet_id: 7, comments: '', ...extra })
const lineas = (n, extra = {}) => Array.from({ length: n }, () => linea(extra))
const pacientes = (extra = {}) => ({
  client_id: 19, authorized_by: 'Dra. Administradora', service_date: '2026-03-10',
  signature: FIRMA, lines: [linea()], ...extra,
})
const foraneos = (extra = {}) => ({
  client_id: 19, authorized_by: 'Dra. Administradora', service_date: '2026-03-10',
  signature: FIRMA, lines: [{ meal: 'desayuno', qty: 3 }, { meal: 'comida', qty: 2 }, { meal: 'cena', qty: 3 }], ...extra,
})
const guardadas = () => comandasRepo.insertComanda.mock.calls.map(c => c[0])
const cargos = () => comandasRepo.addCharge.mock.calls.map(c => ({ id: c[0], name: c[1], price: c[2], qty: c[3] }))

let seq
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-03-10T14:00:00Z'))          // 08:00 en la unidad
  seq = 500
  vi.spyOn(comandasRepo, 'getClient').mockResolvedValue(HOSPITAL)
  vi.spyOn(comandasRepo, 'findDiet').mockImplementation(async (id) => ({ id, name: `Dieta ${id}` }))
  vi.spyOn(comandasRepo, 'insertComanda').mockImplementation(async () => ({ lastID: ++seq }))
  vi.spyOn(comandasRepo, 'findClientService').mockImplementation(async (_c, nombre) => CATALOGO[nombre] ?? null)
  vi.spyOn(comandasRepo, 'addCharge').mockResolvedValue(undefined)
  vi.spyOn(repo, 'ultimoFolio').mockResolvedValue({ n: null })
  vi.spyOn(repo, 'insertVale').mockResolvedValue({ lastID: 77 })
  vi.spyOn(repo, 'borrarVale').mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const nadaEscrito = () => {
  expect(repo.insertVale).not.toHaveBeenCalled()
  expect(comandasRepo.insertComanda).not.toHaveBeenCalled()
}
const rechaza = async (fn, body, status, texto) => {
  await expect(fn(ADC, body)).rejects.toMatchObject({ status, message: expect.stringContaining(texto) })
  nadaEscrito()
}

/* ══════════════════════ PACIENTES ══════════════════════ */
describe('vale de pacientes — lo que se guarda', () => {
  it('una cabecera con folio y firma, y UNA comanda por línea con su piso, dieta y comida', async () => {
    const r = await createValePacientes(ADC, pacientes({
      lines: [linea({ floor: '5', diet_id: 7, comments: 'sin sal' }), linea({ floor: 'PB', diet_id: 8 })],
    }))
    expect(r).toMatchObject({ id: 77, folio: 'DEMOE31-V00001', kind: 'paciente', created: 2, service_date: '2026-03-10' })

    expect(repo.insertVale).toHaveBeenCalledTimes(1)
    expect(repo.insertVale.mock.calls[0][0]).toMatchObject({
      client_id: 19, kind: 'paciente', folio_num: 1, folio: 'DEMOE31-V00001',
      service_date: '2026-03-10', authorized_by: 'Dra. Administradora', signature: FIRMA,
      created_by: 26, created_by_name: 'ADC_HOSPITAL',
    })

    const g = guardadas()
    expect(g).toHaveLength(2)
    expect(g[0]).toMatchObject({
      bed_number: '5', diet_id: 7, diet_name: 'Dieta 7', meal: 'comida', comments: 'sin sal',
      vale_authorized_by: 'Dra. Administradora', vale_id: 77, service_date: '2026-03-10',
      patient_name: null, department: null, double_tray: 0, created_by_name: 'ADC_HOSPITAL',
    })
    expect(g[1]).toMatchObject({ bed_number: 'PB', diet_id: 8, comments: null, vale_id: 77 })
  })

  it('🔑 UN vale abarca desayunos, comidas, cenas y pisos: todo bajo el MISMO folio', async () => {
    const r = await createValePacientes(ADC, pacientes({ lines: [
      linea({ meal: 'desayuno', floor: '2' }), linea({ meal: 'desayuno', floor: '3' }),
      linea({ meal: 'comida', floor: '2' }), linea({ meal: 'cena', floor: 'PB' }),
    ] }))
    expect(repo.insertVale).toHaveBeenCalledTimes(1)
    expect(guardadas().map(c => c.meal)).toEqual(['desayuno', 'desayuno', 'comida', 'cena'])
    expect(guardadas().map(c => c.bed_number)).toEqual(['2', '3', '2', 'PB'])
    expect(new Set(guardadas().map(c => c.vale_id))).toEqual(new Set([77]))
    expect(r.comandas.every(c => c.vale_folio === 'DEMOE31-V00001')).toBe(true)
  })

  it('devuelve las comandas con sus datos (el route las avisa a Cocina una por una)', async () => {
    const r = await createValePacientes(ADC, pacientes({ lines: [linea({ floor: 'Cuarto Piso - Traumatología' })] }))
    expect(r.comandas[0]).toMatchObject({
      id: 501, bed_number: 'Cuarto Piso - Traumatología', diet_name: 'Dieta 7', meal: 'comida',
      status: 'pendiente', vale_id: 77, vale_folio: 'DEMOE31-V00001', vale_authorized_by: 'Dra. Administradora',
    })
  })

  it('el piso se limpia (espacios) y cada dieta distinta se consulta una sola vez', async () => {
    await createValePacientes(ADC, pacientes({ lines: [
      linea({ floor: '  Cuarto   Piso ', diet_id: 7 }), linea({ diet_id: 7 }), linea({ diet_id: 8 }), linea({ diet_id: 7 }),
    ] }))
    expect(guardadas()[0].bed_number).toBe('Cuarto Piso')
    expect(comandasRepo.findDiet).toHaveBeenCalledTimes(2)
  })

  it('sin fecha se toma HOY en la zona de la unidad, y una futura se respeta', async () => {
    await createValePacientes(ADC, pacientes({ service_date: undefined }))
    expect(repo.insertVale.mock.calls[0][0].service_date).toBe('2026-03-10')
    await createValePacientes(ADC, pacientes({ service_date: '2026-03-12' }))
    expect(repo.insertVale.mock.calls[1][0].service_date).toBe('2026-03-12')
  })

  it('el vale entra aunque la ventana de captura ya haya cerrado (es la excepción)', async () => {
    vi.setSystemTime(new Date('2026-03-10T23:30:00Z'))        // 17:30 local: el desayuno y la comida ya cerraron
    await expect(createValePacientes(ADC, pacientes({ lines: [linea({ meal: 'desayuno' })] }))).resolves.toMatchObject({ id: 77 })
  })
})

describe('vale de pacientes — el cargo (SIN «cargo automático»)', () => {
  it('🔑 cobra el SERVICIO BASE de la unidad ×1 por charola, sea cual sea la comida', async () => {
    await createValePacientes(ADC, pacientes({ lines: [
      linea({ meal: 'desayuno' }), linea({ meal: 'comida' }), linea({ meal: 'cena' }),
    ] }))
    expect(cargos()).toEqual([
      { id: 501, name: 'Comida Hospital', price: 159, qty: 1 },
      { id: 502, name: 'Comida Hospital', price: 159, qty: 1 },
      { id: 503, name: 'Comida Hospital', price: 159, qty: 1 },
    ])
  })

  it('NO cobra «Desayuno»/«Comida»/«Cena» a los pacientes: eso es de los foráneos', async () => {
    await createValePacientes(ADC, pacientes({ lines: [linea({ meal: 'desayuno' })] }))
    expect(comandasRepo.findClientService).toHaveBeenCalledTimes(1)
    expect(comandasRepo.findClientService).toHaveBeenCalledWith(19, 'Comida Hospital')
  })

  it('el servicio base se consulta UNA vez para todo el vale', async () => {
    await createValePacientes(ADC, pacientes({ lines: lineas(10) }))
    expect(comandasRepo.findClientService).toHaveBeenCalledTimes(1)
    expect(cargos()).toHaveLength(10)
  })

  it('🔑 no depende de `auto_charge`: cobra aunque esté apagado y no cobra aunque esté prendido sin servicio base', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, auto_charge: 0 })
    await createValePacientes(ADC, pacientes())
    expect(cargos()).toHaveLength(1)

    vi.clearAllMocks()
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, auto_charge: 1, charge_base_service: '' })
    await createValePacientes(ADC, pacientes())
    expect(cargos()).toHaveLength(0)
  })

  it('sin servicio base configurado el vale se registra igual, «sin servicio asignar»', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, charge_base_service: null })
    const r = await createValePacientes(ADC, pacientes())
    expect(r.created).toBe(1)
    expect(cargos()).toHaveLength(0)
    expect(r.comandas[0].charges).toBeUndefined()
  })

  it('un servicio base que ya no existe en el catálogo tampoco bloquea el vale', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, charge_base_service: 'Servicio Fantasma' })
    const r = await createValePacientes(ADC, pacientes())
    expect(r.created).toBe(1)
    expect(cargos()).toHaveLength(0)
  })

  it('si la consulta del servicio falla, el vale se registra igual', async () => {
    comandasRepo.findClientService.mockRejectedValue(new Error('se cayó'))
    await expect(createValePacientes(ADC, pacientes())).resolves.toMatchObject({ created: 1 })
    expect(cargos()).toHaveLength(0)
  })

  it('si falla el cargo de una comanda, la comanda NO se pierde ni se detiene el resto', async () => {
    comandasRepo.addCharge.mockRejectedValueOnce(new Error('falló el cargo'))
    const r = await createValePacientes(ADC, pacientes({ lines: lineas(3) }))
    expect(r.created).toBe(3)
    expect(r.comandas[0].charges).toBeUndefined()
    expect(r.comandas[1].charges).toEqual([{ service_name: 'Comida Hospital', service_price: 159, qty: 1 }])
  })
})

describe('vale de pacientes — validaciones (nada se escribe si falla alguna)', () => {
  const rech = (body, status, texto) => rechaza(createValePacientes, body, status, texto)

  it('la unidad tiene que existir, ser hospital, de formato simple y SIN censo', async () => {
    comandasRepo.getClient.mockResolvedValue(null)
    await rech(pacientes(), 400, 'Empresa no encontrada')
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await rech(pacientes(), 400, 'unidades hospital')
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'retail' })
    await rech(pacientes(), 400, 'unidades hospital')
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' })
    await rech(pacientes(), 400, 'formato simple')
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, uses_census: 1 })
    await rech(pacientes(), 400, 'sin censo')
  })

  it('un hospital solo o una unidad dual sí pueden', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'hospital' })
    await expect(createValePacientes(ADC, pacientes())).resolves.toMatchObject({ id: 77 })
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
    await expect(createValePacientes(ADC, pacientes())).resolves.toMatchObject({ id: 77 })
  })

  it('falta quien autoriza', async () => {
    await rech(pacientes({ authorized_by: '   ' }), 400, 'quien autoriza')
    await rech(pacientes({ authorized_by: undefined }), 400, 'quien autoriza')
    await rech(pacientes({ authorized_by: 'x'.repeat(256) }), 400, 'demasiado largo')
  })

  it('no se puede capturar para una fecha pasada', async () => {
    await rech(pacientes({ service_date: '2026-03-09' }), 400, 'fecha pasada')
  })

  it('🚨 la firma es obligatoria, tiene que ser una imagen y no pasar del tope', async () => {
    await rech(pacientes({ signature: '' }), 400, 'Falta la firma')
    await rech(pacientes({ signature: undefined }), 400, 'Falta la firma')
    await rech(pacientes({ signature: 'texto cualquiera' }), 400, 'no es válida')
    await rech(pacientes({ signature: 'data:image/png;base64,' + 'A'.repeat(400_000) }), 400, 'demasiado grande')
  })

  it('al menos una dieta', async () => {
    await rech(pacientes({ lines: [] }), 400, 'al menos una dieta')
    await rech(pacientes({ lines: undefined }), 400, 'al menos una dieta')
  })

  it('🚨 150 líneas pasan, 151 dicen «Límite superado para esta operación»', async () => {
    await createValePacientes(ADC, pacientes({ lines: lineas(150) }))
    expect(guardadas()).toHaveLength(150)
    vi.clearAllMocks()
    await rech(pacientes({ lines: lineas(151) }), 400, 'Límite superado para esta operación')
  })

  it('cada línea lleva comida válida, piso válido, dieta y comentario corto, con su número de línea', async () => {
    await rech(pacientes({ lines: [linea(), linea({ meal: 'merienda' })] }), 400, 'Línea 2: servicio no válido')
    await rech(pacientes({ lines: [linea({ meal: 'colacion_matutina' })] }), 400, 'servicio no válido')
    await rech(pacientes({ lines: [linea({ floor: '' })] }), 400, 'Línea 1: Número de piso requerido')
    await rech(pacientes({ lines: [linea(), linea({ floor: '5<script>' })] }), 400, 'Línea 2: Piso inválido')
    await rech(pacientes({ lines: [linea({ diet_id: null })] }), 400, 'Línea 1: dieta requerida')
    await rech(pacientes({ lines: [linea({ comments: 'x'.repeat(201) })] }), 400, 'Línea 1: el comentario')
  })

  it('una dieta que no es de la unidad se rechaza con su línea', async () => {
    comandasRepo.findDiet.mockResolvedValue(null)
    await rech(pacientes({ lines: [linea(), linea({ diet_id: 99 })] }), 400, 'dieta no válida')
  })
})

/* ══════════════════════ FORÁNEOS ══════════════════════ */
describe('vale de foráneos — lo que se guarda', () => {
  it('una comanda por cantidad por comida, sin piso, sin dieta y sin personas', async () => {
    const r = await createValeForaneos(ADC, foraneos())
    expect(r).toMatchObject({ id: 77, folio: 'DEMOE31-V00001', kind: 'foraneo', created: 3, total: 8 })
    expect(repo.insertVale.mock.calls[0][0]).toMatchObject({ kind: 'foraneo', authorized_by: 'Dra. Administradora', signature: FIRMA })

    const g = guardadas()
    expect(g.map(c => [c.meal, c.bulk_qty])).toEqual([['desayuno', 3], ['comida', 2], ['cena', 3]])
    for (const c of g) {
      expect(c).toMatchObject({
        bulk_concept: 'Foráneos', vale_authorized_by: 'Dra. Administradora', vale_id: 77,
        bed_number: null, diet_id: null, patient_name: null, department: null, double_tray: 0,
      })
    }
  })

  it('suma las líneas repetidas de una comida y respeta el orden', async () => {
    await createValeForaneos(ADC, foraneos({ lines: [
      { meal: 'cena', qty: 1 }, { meal: 'desayuno', qty: 2 }, { meal: 'cena', qty: 4 },
    ] }))
    expect(guardadas().map(c => [c.meal, c.bulk_qty])).toEqual([['desayuno', 2], ['cena', 5]])
  })

  it('la nota opcional va en cada comanda', async () => {
    await createValeForaneos(ADC, foraneos({ comments: 'rotación de residentes' }))
    expect(guardadas().every(c => c.comments === 'rotación de residentes')).toBe(true)
    vi.clearAllMocks()
    await createValeForaneos(ADC, foraneos())
    expect(guardadas().every(c => c.comments === null)).toBe(true)
  })

  it('devuelve las comandas con folio para avisar a Cocina', async () => {
    const r = await createValeForaneos(ADC, foraneos({ lines: [{ meal: 'comida', qty: 4 }] }))
    expect(r.comandas).toEqual([expect.objectContaining({
      id: 501, meal: 'comida', bulk_qty: 4, bulk_concept: 'Foráneos', status: 'pendiente',
      vale_id: 77, vale_folio: 'DEMOE31-V00001',
    })])
  })
})

describe('vale de foráneos — el cargo (el servicio de SU comida, por nombre, ×N)', () => {
  it('🔑 desayuno → «Desayuno», comida → «Comida», cena → «Cena», cada uno ×N y con su propio precio', async () => {
    await createValeForaneos(ADC, foraneos())
    expect(cargos()).toEqual([
      { id: 501, name: 'Desayuno', price: 150, qty: 3 },
      { id: 502, name: 'Comida',   price: 160, qty: 2 },
      { id: 503, name: 'Cena',     price: 170, qty: 3 },
    ])
  })

  it('🔑 NO usa el servicio base ni `auto_charge`', async () => {
    await createValeForaneos(ADC, foraneos())
    const pedidos = comandasRepo.findClientService.mock.calls.map(c => c[1])
    expect(pedidos).not.toContain('Comida Hospital')
    expect(pedidos.sort()).toEqual(['Cena', 'Comida', 'Desayuno'])
    vi.clearAllMocks()
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, auto_charge: 0, charge_base_service: null })
    await createValeForaneos(ADC, foraneos())
    expect(cargos()).toHaveLength(3)
  })

  it('solo consulta las comidas que el vale trae', async () => {
    await createValeForaneos(ADC, foraneos({ lines: [{ meal: 'cena', qty: 2 }] }))
    expect(comandasRepo.findClientService.mock.calls.map(c => c[1])).toEqual(['Cena'])
  })

  it('si una unidad no tiene ese servicio, esa comanda queda «sin servicio asignar» y las demás cobran', async () => {
    comandasRepo.findClientService.mockImplementation(async (_c, n) => (n === 'Comida' ? null : CATALOGO[n]))
    const r = await createValeForaneos(ADC, foraneos())
    expect(r.created).toBe(3)
    expect(cargos().map(c => c.name)).toEqual(['Desayuno', 'Cena'])
    expect(r.comandas[1].charges).toBeUndefined()
  })

  it('si falla el cargo, la comanda no se pierde', async () => {
    comandasRepo.addCharge.mockRejectedValueOnce(new Error('falló'))
    const r = await createValeForaneos(ADC, foraneos())
    expect(r.created).toBe(3)
  })
})

describe('vale de foráneos — validaciones (nada se escribe si falla alguna)', () => {
  const rech = (body, status, texto) => rechaza(createValeForaneos, body, status, texto)

  it('🚨 los foráneos solo existen en una unidad con COMEDOR: un hospital sin comedor los rechaza', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'hospital' })
    await rech(foraneos(), 400, 'con comedor y hospital')
    expect(comandasRepo.insertComanda).not.toHaveBeenCalled()
    // los vales de PACIENTES siguen valiendo en el hospital sin comedor
    await expect(createValePacientes(ADC, pacientes())).resolves.toBeTruthy()
  })

  it('mismas reglas de unidad, autorización, fecha y firma que los pacientes', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' })
    await rech(foraneos(), 400, 'formato simple')
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await rech(foraneos(), 400, 'unidades hospital')
    comandasRepo.getClient.mockResolvedValue(HOSPITAL)
    await rech(foraneos({ authorized_by: '' }), 400, 'quien autoriza')
    await rech(foraneos({ service_date: '2026-03-01' }), 400, 'fecha pasada')
    await rech(foraneos({ signature: '' }), 400, 'Falta la firma')
    await rech(foraneos({ signature: 'x' }), 400, 'no es válida')
  })

  it('al menos un servicio', async () => {
    await rech(foraneos({ lines: [] }), 400, 'al menos un servicio')
    await rech(foraneos({ lines: undefined }), 400, 'al menos un servicio')
  })

  it('cantidades y comidas válidas', async () => {
    await rech(foraneos({ lines: [{ meal: 'comida', qty: 0 }] }), 400, 'Línea 1: la cantidad')
    await rech(foraneos({ lines: [{ meal: 'comida', qty: 1.5 }] }), 400, 'la cantidad')
    await rech(foraneos({ lines: [{ meal: 'merienda', qty: 2 }] }), 400, 'servicio no válido')
  })

  it('🚨 500 por comida pasan, 501 dicen «Límite superado para esta operación»', async () => {
    await createValeForaneos(ADC, foraneos({ lines: [{ meal: 'comida', qty: 500 }] }))
    expect(guardadas()[0].bulk_qty).toBe(500)
    vi.clearAllMocks()
    await rech(foraneos({ lines: [{ meal: 'comida', qty: 501 }] }), 400, 'Límite superado para esta operación')
  })

  it('demasiadas líneas también dicen el límite', async () => {
    await rech(foraneos({ lines: Array.from({ length: 151 }, () => ({ meal: 'comida', qty: 1 })) }), 400, 'Límite superado')
  })

  it('la nota no puede pasar de 200 caracteres', async () => {
    await rech(foraneos({ comments: 'x'.repeat(201) }), 400, 'La nota')
  })
})

/* ══════════════════════ FOLIO ══════════════════════ */
describe('folio', () => {
  it('es el siguiente consecutivo de la UNIDAD', async () => {
    repo.ultimoFolio.mockResolvedValue({ n: 41 })
    const r = await createValePacientes(ADC, pacientes())
    expect(r.folio).toBe('DEMOE31-V00042')
    expect(repo.ultimoFolio).toHaveBeenCalledWith(19)
    expect(repo.insertVale.mock.calls[0][0]).toMatchObject({ folio_num: 42, folio: 'DEMOE31-V00042' })
  })

  it('sin vales previos empieza en 1', async () => {
    repo.ultimoFolio.mockResolvedValue(null)
    expect((await createValeForaneos(ADC, foraneos())).folio).toBe('DEMOE31-V00001')
  })

  it('🚨 una unidad SIN código usa su id: no se bloquea el registro', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, id: 132, code: null })
    expect((await createValePacientes(ADC, pacientes({ client_id: 132 }))).folio).toBe('U132-V00001')
  })

  it('los folios de pacientes y de foráneos comparten el MISMO consecutivo de la unidad', async () => {
    repo.ultimoFolio.mockResolvedValueOnce({ n: null }).mockResolvedValueOnce({ n: 1 })
    expect((await createValePacientes(ADC, pacientes())).folio).toBe('DEMOE31-V00001')
    expect((await createValeForaneos(ADC, foraneos())).folio).toBe('DEMOE31-V00002')
  })

  it('🚨 si dos registros toman el mismo número (2627), se reintenta con el siguiente', async () => {
    repo.ultimoFolio.mockResolvedValueOnce({ n: 4 }).mockResolvedValueOnce({ n: 5 })
    repo.insertVale
      .mockRejectedValueOnce(Object.assign(new Error('duplicado'), { number: 2627 }))
      .mockResolvedValueOnce({ lastID: 90 })
    const r = await createValePacientes(ADC, pacientes())
    expect(r.folio).toBe('DEMOE31-V00006')
    expect(r.id).toBe(90)
    expect(repo.insertVale).toHaveBeenCalledTimes(2)
    expect(guardadas()[0].vale_id).toBe(90)
  })

  it('también se reintenta con el 2601 (índice único)', async () => {
    repo.insertVale
      .mockRejectedValueOnce(Object.assign(new Error('duplicado'), { number: 2601 }))
      .mockResolvedValueOnce({ lastID: 91 })
    await expect(createValeForaneos(ADC, foraneos())).resolves.toMatchObject({ id: 91 })
  })

  it('si el choque no se acaba, a los 5 intentos da 409 y no escribe comandas', async () => {
    repo.insertVale.mockRejectedValue(Object.assign(new Error('duplicado'), { number: 2627 }))
    await expect(createValePacientes(ADC, pacientes())).rejects.toMatchObject({ status: 409 })
    expect(repo.insertVale).toHaveBeenCalledTimes(5)
    expect(comandasRepo.insertComanda).not.toHaveBeenCalled()
  })

  it('un error que NO es de duplicado no se reintenta: sale tal cual', async () => {
    repo.insertVale.mockRejectedValue(new Error('se cayó la base'))
    await expect(createValePacientes(ADC, pacientes())).rejects.toThrow('se cayó la base')
    expect(repo.insertVale).toHaveBeenCalledTimes(1)
  })
})

/* ══════════════════════ FALLOS A MEDIAS ══════════════════════ */
describe('fallos a medias', () => {
  it('si falla la PRIMERA comanda se quita la cabecera (el folio vuelve a quedar libre) y sale el error original', async () => {
    comandasRepo.insertComanda.mockRejectedValueOnce(new Error('falló la comanda'))
    await expect(createValePacientes(ADC, pacientes({ lines: lineas(3) }))).rejects.toThrow('falló la comanda')
    expect(repo.borrarVale).toHaveBeenCalledWith(77)
  })

  it('si falla una posterior NO se borra lo creado, y el error dice el folio y cuántas quedaron', async () => {
    comandasRepo.insertComanda
      .mockResolvedValueOnce({ lastID: 601 })
      .mockRejectedValueOnce(new Error('falló la segunda'))
    const e = await createValePacientes(ADC, pacientes({ lines: lineas(3) })).catch(x => x)
    expect(e.status).toBe(500)
    expect(e.message).toContain('1 de 3 comandas del vale DEMOE31-V00001')
    expect(e.comandas).toEqual([expect.objectContaining({ id: 601, vale_folio: 'DEMOE31-V00001' })])
    expect(repo.borrarVale).not.toHaveBeenCalled()
  })

  it('lo mismo en foráneos', async () => {
    comandasRepo.insertComanda
      .mockResolvedValueOnce({ lastID: 701 })
      .mockRejectedValueOnce(new Error('falló'))
    const e = await createValeForaneos(ADC, foraneos()).catch(x => x)
    expect(e.message).toContain('1 de 3 comandas del vale')
    expect(e.comandas).toHaveLength(1)
  })

  it('si falla también el borrado de limpieza, sale igual el error original', async () => {
    comandasRepo.insertComanda.mockRejectedValueOnce(new Error('error original'))
    repo.borrarVale.mockRejectedValueOnce(new Error('y el borrado también'))
    await expect(createValeForaneos(ADC, foraneos())).rejects.toThrow('error original')
  })
})

/* ══════════════════════ LECTURA ══════════════════════ */
describe('vales del día', () => {
  const cab = (extra) => ({ id: 77, kind: 'paciente', folio: 'DEMOE31-V00001', service_date: new Date('2026-03-10T00:00:00Z'),
    authorized_by: 'Dra. Ana', created_by_name: 'ADC_HOSPITAL', created_at: '2026-03-10T14:05:00Z', tiene_firma: 1, ...extra })

  beforeEach(() => {
    vi.spyOn(repo, 'valesDelDia').mockResolvedValue([cab(), cab({ id: 78, kind: 'foraneo', folio: 'DEMOE31-V00002', tiene_firma: 0 })])
    vi.spyOn(repo, 'lineasDe').mockResolvedValue([
      { vale_id: 77, meal: 'comida', bed_number: '5', diet_name: 'Dieta normal', bulk_qty: null, n: 2 },
      { vale_id: 77, meal: 'comida', bed_number: 'PB', diet_name: 'Dieta blanda', bulk_qty: null, n: 1 },
      { vale_id: 78, meal: 'desayuno', bed_number: null, diet_name: null, bulk_qty: 3, n: 1 },
      { vale_id: 78, meal: 'cena', bed_number: null, diet_name: null, bulk_qty: 4, n: 1 },
    ])
  })

  it('arma cada vale con SU resumen y SU total, sin la firma', async () => {
    const r = await listarDelDia(19, '2026-03-10')
    expect(r[0]).toEqual({
      id: 77, kind: 'paciente', folio: 'DEMOE31-V00001', service_date: '2026-03-10',
      authorized_by: 'Dra. Ana', created_by_name: 'ADC_HOSPITAL', created_at: '2026-03-10T14:05:00Z',
      tiene_firma: true, total: 3,
      lineas: [
        { meal: 'comida', piso: '5', dieta: 'Dieta normal', n: 2 },
        { meal: 'comida', piso: 'PB', dieta: 'Dieta blanda', n: 1 },
      ],
    })
    expect(r[1]).toMatchObject({
      kind: 'foraneo', tiene_firma: false, total: 7,
      lineas: [{ meal: 'desayuno', qty: 3 }, { meal: 'cena', qty: 4 }],
    })
    expect(JSON.stringify(r)).not.toContain('signature')
  })

  it('el vale de foráneos trae su nota; el de pacientes y el foráneo sin nota, no', async () => {
    repo.lineasDe.mockResolvedValue([
      { vale_id: 77, meal: 'comida', bed_number: '5', diet_name: 'Dieta normal', bulk_qty: null, n: 1, nota: 'comentario de una charola' },
      { vale_id: 78, meal: 'desayuno', bed_number: null, diet_name: null, bulk_qty: 3, n: 1, nota: 'Personal en capacitación' },
    ])
    const r = await listarDelDia(19, '2026-03-10')
    expect(r[0]).not.toHaveProperty('nota')            // en pacientes cada charola tiene su comentario
    expect(r[1].nota).toBe('Personal en capacitación')
    repo.lineasDe.mockResolvedValue([{ vale_id: 78, meal: 'cena', bed_number: null, diet_name: null, bulk_qty: 4, n: 1, nota: null }])
    expect((await listarDelDia(19, '2026-03-10'))[1]).not.toHaveProperty('nota')
  })

  it('pasa el tipo al repositorio, o null si no se filtra', async () => {
    await listarDelDia(19, '2026-03-10', 'foraneo')
    expect(repo.valesDelDia).toHaveBeenLastCalledWith(19, '2026-03-10', 'foraneo')
    await listarDelDia(19, '2026-03-10')
    expect(repo.valesDelDia).toHaveBeenLastCalledWith(19, '2026-03-10', null)
    await expect(listarDelDia(19, '2026-03-10', 'otro')).rejects.toMatchObject({ status: 400 })
  })

  it('sin fecha pide HOY en la zona de la unidad', async () => {
    await listarDelDia(19, undefined)
    expect(repo.valesDelDia).toHaveBeenCalledWith(19, '2026-03-10', null)
  })

  it('sin vales no consulta resúmenes de más', async () => {
    repo.valesDelDia.mockResolvedValue([])
    expect(await listarDelDia(19, '2026-03-10')).toEqual([])
    expect(repo.lineasDe).toHaveBeenCalledWith([])
  })

  it('solo para unidades de hospital', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await expect(listarDelDia(19, '2026-03-10')).rejects.toMatchObject({ status: 400 })
  })
})

describe('la firma, aparte', () => {
  it('se entrega por su cuenta y acotada a la unidad', async () => {
    vi.spyOn(repo, 'firmaDe').mockResolvedValue({ signature: FIRMA })
    expect(await obtenerFirma(19, 77)).toEqual({ signature: FIRMA })
    expect(repo.firmaDe).toHaveBeenCalledWith(77, 19)
  })

  it('un vale sin firma o de otra unidad da 404', async () => {
    vi.spyOn(repo, 'firmaDe').mockResolvedValue(null)
    await expect(obtenerFirma(19, 99)).rejects.toMatchObject({ status: 404 })
    repo.firmaDe.mockResolvedValue({ signature: '' })
    await expect(obtenerFirma(19, 77)).rejects.toMatchObject({ status: 404 })
  })
})

/* Lo que no se puede probar sin Express ni base: que esté CABLEADO. */
describe('cableado (por texto)', () => {
  const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

  it('las cuatro rutas exigen el feature VALES y el router está montado', () => {
    const src = leer('../routes/vales.js')
    for (const r of ["post('/pacientes'", "post('/foraneos'", "get('/'", "get('/:id/firma'"]) {
      const i = src.indexOf(`router.${r}`)
      expect(i, r).toBeGreaterThan(-1)
      expect(src.slice(i, i + 90), r).toContain('requireFeature(F.VALES)')
    }
    expect(leer('../index.js')).toContain("app.use('/api/vales'")
  })

  it('el route avisa a Cocina una comanda por una, también cuando el guardado falla a medias', () => {
    const src = leer('../routes/vales.js')
    expect(src).toContain("r.comandas.forEach(c => broadcast({ type: 'comanda', data: c }))")
    expect(src).toContain('e.comandas.forEach')
  })

  it('🔑 el servicio NO usa el cargo automático (ni auto_charge ni planDeCargos)', () => {
    const src = leer('./vales.service.js')
    expect(src).not.toContain("require('../lib/cargos')")
    expect(src).not.toContain('cargosAutomaticos(')
    expect(src).not.toContain('planDeCargos(')
    expect(src).not.toMatch(/client\.auto_charge/)
  })

  it('el INSERT de comandas guarda `vale_id` y las lecturas devuelven el folio', () => {
    const repoSrc = leer('../repositories/comandas.repo.js')
    expect(repoSrc).toContain('bulk_concept, vale_id)')
    expect(repoSrc).toContain('c.vale_id ?? null')
    expect(repoSrc.match(/v\.folio AS vale_folio/g)).toHaveLength(3)      // lista del día + historial + Excel Detallado
    expect(repoSrc).toContain('LEFT JOIN vales v ON v.id = c.vale_id')
    expect(repoSrc).toMatch(/SELECT id, name, type, code,|code, auto_charge/)   // getClient trae `code` para el folio
  })

  it('el esquema declara la tabla con su restricción única, la columna y los índices', () => {
    const db = leer('../db.js')
    for (const t of ["OBJECT_ID('vales'", 'CONSTRAINT UQ_vales_folio UNIQUE (client_id, folio_num)',
                     "'vale_id', 'INT NULL'", 'IX_vales_client_fecha', 'IX_comandas_vale'])
      expect(db, t).toContain(t)
  })

  it('la captura por piso y los vales comparten la MISMA validación de piso', () => {
    const c = leer('./comandas.service.js')
    expect(c).toContain('const floor = validarPiso(body.floor)')
    expect(leer('./vales.service.js')).toContain('validarPiso(l?.floor)')
    expect(require('./comandas.service.js').validarPiso).toBeTypeOf('function')
  })
})
