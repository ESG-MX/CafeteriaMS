import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   CAPTURA POR PISO (formato simple): un piso + N dietas con su comentario.

   Cada línea es UNA charola y UNA comanda. Lo que protegen estas pruebas:
   · TODO se valida antes de insertar — una línea mala no deja el lote a medias.
   · El servicio y la fecha se resuelven UNA vez para todo el lote.
   · El cargo automático se aplica por línea, y si falla la comanda no se pierde.
   · No se abre a las unidades detalladas ni con censo (Demo Company C no cambia).

   Mismo método que comandas.service.test.js: createRequire + vi.spyOn sobre el
   repositorio (vi.mock no intercepta los require() internos de un módulo CJS).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/comandas.repo')
const { createFloorComandas, MAX_LINEAS_PISO, MAX_COMENTARIO } = require('./comandas.service.js')

const HOSPITAL = { id: 1, name: 'Hospital X', type: 'hospital', comanda_mode: 'simple', timezone_offset: -6 }
const CAPTURISTA = { role: 'comandas', id: 5, username: 'cap' }
const ADMIN = { role: 'super_admin', id: 1, username: 'root' }

const TZ_OFFSET_H = -6
function relojLocal(hhmm, fecha = '2026-03-10') {
  const [h, m] = hhmm.split(':').map(Number)
  vi.setSystemTime(new Date(new Date(`${fecha}T00:00:00Z`).getTime()
    + (h * 60 + m) * 60_000 - TZ_OFFSET_H * 3_600_000))
}

const lineas = (n, extra = {}) => Array.from({ length: n }, () => ({ diet_id: 7, comments: '', ...extra }))
const pedido = (extra = {}) => ({
  client_id: 1, floor: '5', meal: 'comida', lines: lineas(2), ...extra,
})
const guardados = () => repo.insertComanda.mock.calls.map(c => c[0])

let seq
beforeEach(() => {
  vi.useFakeTimers()
  relojLocal('08:00')                       // comida cierra 12:00 → abierta
  seq = 100
  vi.spyOn(repo, 'getClient').mockResolvedValue(HOSPITAL)
  vi.spyOn(repo, 'getMealWindowRows').mockResolvedValue([])
  vi.spyOn(repo, 'findDiet').mockImplementation(async (id) => ({ id, name: `Dieta ${id}` }))
  vi.spyOn(repo, 'insertComanda').mockImplementation(async () => ({ lastID: ++seq }))
  vi.spyOn(repo, 'findClientService').mockResolvedValue({ name: 'Servicio de Alimentos', price: 73 })
  vi.spyOn(repo, 'addCharge').mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('captura por piso — lo que se guarda', () => {
  it('una comanda por línea, todas con el mismo piso, servicio y fecha', async () => {
    const r = await createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7, comments: '' }, { diet_id: 8, comments: 'doble de agua' }, { diet_id: 7, comments: '' }],
    }))
    expect(r.created).toBe(3)
    const g = guardados()
    expect(g).toHaveLength(3)
    expect(g.every(c => c.bed_number === '5' && c.meal === 'comida' && c.service_date === '2026-03-10')).toBe(true)
    expect(g.map(c => c.diet_id)).toEqual([7, 8, 7])
  })

  it('cada línea conserva SU comentario (vacío = null)', async () => {
    await createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7, comments: '  sin sal ' }, { diet_id: 7, comments: '' }],
    }))
    expect(guardados().map(c => c.comments)).toEqual(['sin sal', null])
  })

  it('no lleva datos de paciente: es una comanda de formato simple', async () => {
    await createFloorComandas(CAPTURISTA, pedido())
    for (const c of guardados()) {
      expect(c).toMatchObject({ patient_id: null, patient_name: null, department: null,
        consistency: null, double_portion: null, double_tray: 0, vale_authorized_by: null })
      expect(c.confirmed_by).toBeNull()   // la captura a mano NO nace confirmada
    }
  })

  it('devuelve cada comanda con id y datos para avisar a Cocina', async () => {
    const r = await createFloorComandas(CAPTURISTA, pedido())
    expect(r.comandas.map(c => c.id)).toEqual([101, 102])
    expect(r.comandas[0]).toMatchObject({ client_id: 1, bed_number: '5', meal: 'comida',
      diet_name: 'Dieta 7', status: 'pendiente', created_by_name: 'cap' })
    expect(r.floor).toBe('5')
  })

  it('consulta cada dieta distinta UNA vez, no una por línea', async () => {
    await createFloorComandas(CAPTURISTA, pedido({ lines: lineas(10) }))
    expect(repo.findDiet).toHaveBeenCalledTimes(1)
  })
})

describe('captura por piso — el piso', () => {
  it.each([
    ['5'], ['PB'], ['Piso 5'], ['Cuarto Piso - Traumatología'], ['Pediatría, ala B/2'], ['3.er piso'],
  ])('acepta %j', async (piso) => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ floor: piso }))).resolves.toBeTruthy()
  })

  it('llega hasta 50 caracteres y 51 se rechaza', async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ floor: 'a'.repeat(50) }))).resolves.toBeTruthy()
    await expect(createFloorComandas(CAPTURISTA, pedido({ floor: 'a'.repeat(51) })))
      .rejects.toMatchObject({ status: 400 })
  })

  it.each([[''], ['   '], [undefined], ['piso#5'], ['<b>5</b>'], ["5'; DROP"], ['...'], ['- - -']])(
    'rechaza %j', async (piso) => {
      await expect(createFloorComandas(CAPTURISTA, pedido({ floor: piso })))
        .rejects.toMatchObject({ status: 400 })
      expect(repo.insertComanda).not.toHaveBeenCalled()
    })

  it('colapsa los espacios internos y recorta los de las orillas', async () => {
    await createFloorComandas(CAPTURISTA, pedido({ floor: '  Cuarto   Piso ' }))
    expect(guardados()[0].bed_number).toBe('Cuarto Piso')
  })
})

describe('captura por piso — las líneas', () => {
  it('sin líneas se rechaza', async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ lines: [] }))).rejects.toMatchObject({ status: 400 })
    await expect(createFloorComandas(CAPTURISTA, pedido({ lines: undefined }))).rejects.toMatchObject({ status: 400 })
  })

  it(`el tope es ${MAX_LINEAS_PISO} por registro`, async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ lines: lineas(MAX_LINEAS_PISO) }))).resolves.toBeTruthy()
    repo.insertComanda.mockClear()
    await expect(createFloorComandas(CAPTURISTA, pedido({ lines: lineas(MAX_LINEAS_PISO + 1) })))
      .rejects.toMatchObject({ status: 400 })
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it(`el comentario llega a ${MAX_COMENTARIO} caracteres y uno más se rechaza, nombrando la línea`, async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7, comments: 'x'.repeat(MAX_COMENTARIO) }],
    }))).resolves.toBeTruthy()
    repo.insertComanda.mockClear()
    await expect(createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7, comments: '' }, { diet_id: 7, comments: 'x'.repeat(MAX_COMENTARIO + 1) }],
    }))).rejects.toThrow(/Línea 2/)
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('una línea sin dieta rechaza TODO el lote', async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7 }, { diet_id: 7 }, { comments: 'sin dieta' }],
    }))).rejects.toThrow(/Línea 3/)
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('una dieta que no existe rechaza TODO el lote, nombrando la línea', async () => {
    repo.findDiet.mockImplementation(async (id) => (id === 99 ? null : { id, name: `Dieta ${id}` }))
    await expect(createFloorComandas(CAPTURISTA, pedido({
      lines: [{ diet_id: 7 }, { diet_id: 99 }, { diet_id: 7 }],
    }))).rejects.toThrow(/Línea 2/)
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })
})

describe('captura por piso — horario (misma regla que la cama)', () => {
  it('con la ventana cerrada no se crea NINGUNA línea', async () => {
    relojLocal('12:30')   // comida cerró a las 12:00
    await expect(createFloorComandas(CAPTURISTA, pedido())).rejects.toThrow(/cerró/)
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('super_admin hace override de la ventana', async () => {
    relojLocal('12:30')
    await expect(createFloorComandas(ADMIN, pedido())).resolves.toBeTruthy()
  })

  it('no se captura para una fecha pasada', async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ service_date: '2026-03-09' })))
      .rejects.toMatchObject({ status: 400 })
  })

  it('un servicio inválido se rechaza', async () => {
    await expect(createFloorComandas(CAPTURISTA, pedido({ meal: 'merienda' })))
      .rejects.toMatchObject({ status: 400 })
  })

  it('con auto_meal el reloj asigna y las líneas caen TODAS en el mismo servicio', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, auto_meal: 1 })
    relojLocal('11:00')
    await createFloorComandas(CAPTURISTA, pedido({ meal: undefined, lines: lineas(5) }))
    expect(new Set(guardados().map(c => c.meal))).toEqual(new Set(['comida']))
    // La ventana se consultó UNA vez para todo el lote, no una por línea.
    expect(repo.getMealWindowRows).toHaveBeenCalledTimes(1)
  })
})

describe('captura por piso — cargo automático', () => {
  const AUTO = { ...HOSPITAL, auto_charge: 1, charge_base_service: 'Servicio de Alimentos' }

  it('con auto_charge cada línea nace con su cargo (servicio base ×1)', async () => {
    repo.getClient.mockResolvedValue(AUTO)
    const r = await createFloorComandas(CAPTURISTA, pedido({ lines: lineas(3) }))
    expect(repo.addCharge).toHaveBeenCalledTimes(3)
    expect(repo.addCharge).toHaveBeenNthCalledWith(1, 101, 'Servicio de Alimentos', 73, 1)
    expect(repo.addCharge).toHaveBeenNthCalledWith(3, 103, 'Servicio de Alimentos', 73, 1)
    expect(r.comandas[0].charges).toEqual([{ service_name: 'Servicio de Alimentos', service_price: 73, qty: 1 }])
  })

  it('el precio se busca UNA vez para todo el lote', async () => {
    repo.getClient.mockResolvedValue(AUTO)
    await createFloorComandas(CAPTURISTA, pedido({ lines: lineas(10) }))
    expect(repo.findClientService).toHaveBeenCalledTimes(1)
  })

  it('sin auto_charge no se asigna ningún cargo (lo hace el ADC)', async () => {
    await createFloorComandas(CAPTURISTA, pedido())
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('con auto_charge pero sin servicio base no se cobra nada', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, auto_charge: 1, charge_base_service: null })
    await createFloorComandas(CAPTURISTA, pedido())
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('un servicio que ya no está en el catálogo no factura, pero las comandas se registran', async () => {
    repo.getClient.mockResolvedValue(AUTO)
    repo.findClientService.mockResolvedValue(undefined)
    const r = await createFloorComandas(CAPTURISTA, pedido())
    expect(r.created).toBe(2)
    expect(repo.addCharge).not.toHaveBeenCalled()
  })

  it('🚨 si el cargo falla la comanda NO se pierde', async () => {
    repo.getClient.mockResolvedValue(AUTO)
    repo.addCharge.mockRejectedValue(new Error('deadlock'))
    const r = await createFloorComandas(CAPTURISTA, pedido())
    expect(r.created).toBe(2)
  })
})

describe('captura por piso — a quién se abre', () => {
  it('rechaza una unidad que no es hospital', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor' })
    await expect(createFloorComandas(CAPTURISTA, pedido())).rejects.toMatchObject({ status: 400 })
  })

  it('acepta una unidad DUAL en formato simple', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, type: 'comedor,hospital' })
    await expect(createFloorComandas(CAPTURISTA, pedido())).resolves.toBeTruthy()
  })

  it('🚨 NO se abre al formato detallado (Demo Company C no cambia)', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, comanda_mode: 'detailed' })
    await expect(createFloorComandas(CAPTURISTA, pedido())).rejects.toMatchObject({ status: 400 })
    expect(repo.insertComanda).not.toHaveBeenCalled()
  })

  it('no se abre a una unidad con censo', async () => {
    repo.getClient.mockResolvedValue({ ...HOSPITAL, uses_census: 1 })
    await expect(createFloorComandas(CAPTURISTA, pedido())).rejects.toMatchObject({ status: 400 })
  })

  it('empresa inexistente → 404', async () => {
    repo.getClient.mockResolvedValue(undefined)
    await expect(createFloorComandas(CAPTURISTA, pedido())).rejects.toMatchObject({ status: 404 })
  })
})

describe('captura por piso — un fallo de base a mitad del guardado', () => {
  it('dice cuántas dietas sí quedaron y las entrega para avisar a Cocina', async () => {
    repo.insertComanda
      .mockResolvedValueOnce({ lastID: 1 })
      .mockResolvedValueOnce({ lastID: 2 })
      .mockRejectedValueOnce(new Error('conexión perdida'))
    const e = await createFloorComandas(CAPTURISTA, pedido({ lines: lineas(5) })).catch(x => x)
    expect(e.status).toBe(500)
    expect(e.message).toMatch(/2 de 5/)
    expect(e.comandas.map(c => c.id)).toEqual([1, 2])
  })
})
