import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* El servicio de la PLACA mensual: quién la puede pedir, de dónde sale el costo y que las cifras sean las
   de la base. Ver CLAUDE.md → Placa mensual. */
const require = createRequire(import.meta.url)
const comandasRepo = require('../repositories/comandas.repo')
const repo = require('../repositories/placa.repo')
const { buildPlacaMensual } = require('./placa.service')

const DUAL = {
  id: 19, name: 'DEMO SIMPLE REGIONAL', type: 'comedor,hospital', comanda_mode: 'simple', uses_census: 0,
  charge_base_service: 'Comida Hospital',
}
const valor = async (buf, a) => {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf)
  const v = wb.worksheets[0].getCell(a).value
  // exceljs no entrega el resultado de una fórmula cuando vale 0: un valor guardado de 0 llega sin `result`
  return v && typeof v === 'object' && (v.formula || v.sharedFormula) ? (v.result ?? 0) : v
}
const rechaza = async (args, status, texto) => {
  const e = await buildPlacaMensual(args).then(() => null, x => x)
  expect(e, 'debió rechazar').toBeTruthy()
  expect(e.status).toBe(status)
  expect(e.message).toContain(texto)
}

beforeEach(() => {
  vi.spyOn(comandasRepo, 'getClient').mockResolvedValue(DUAL)
  vi.spyOn(comandasRepo, 'findClientService').mockResolvedValue({ name: 'Comida Hospital', price: 159 })
  vi.spyOn(repo, 'comprasPorDia').mockResolvedValue([{ dia: new Date('2026-10-12T00:00:00Z'), n: 1 }])
  vi.spyOn(repo, 'comandasPorDia').mockResolvedValue([
    { dia: new Date('2026-10-12T00:00:00Z'), n: 1 }, { dia: new Date('2026-10-16T00:00:00Z'), n: 30 },
  ])
})
afterEach(() => vi.restoreAllMocks())

describe('placa mensual: quién la puede pedir', () => {
  it('una dual y un Demo Simple sí', async () => {
    await expect(buildPlacaMensual({ clientId: 19, mes: '2026-10' })).resolves.toBeTruthy()
    comandasRepo.getClient.mockResolvedValue({ ...DUAL, type: 'hospital' })
    await expect(buildPlacaMensual({ clientId: 78, mes: '2026-10' })).resolves.toBeTruthy()
  })

  it('🚨 Demo Company C, comedor solo y retail NO: 400, y no se consulta nada', async () => {
    for (const unidad of [{ type: 'hospital', comanda_mode: 'detailed', uses_census: 1 }, { type: 'comedor' }, { type: 'retail' }]) {
      comandasRepo.getClient.mockResolvedValue({ ...DUAL, ...unidad })
      await rechaza({ clientId: 2, mes: '2026-10' }, 400, 'Demo Simple y de las duales')
    }
    expect(repo.comprasPorDia).not.toHaveBeenCalled()
    expect(repo.comandasPorDia).not.toHaveBeenCalled()
  })

  it('sin unidad (el operador con «Todos los clientes») no hay placa: es de UNA unidad', async () => {
    await rechaza({ clientId: null, mes: '2026-10' }, 400, 'Elige una unidad')
  })

  it('una unidad inexistente o dada de baja', async () => {
    comandasRepo.getClient.mockResolvedValue(undefined)
    await rechaza({ clientId: 999, mes: '2026-10' }, 400, 'no encontrada')
  })

  it('un mes inválido se rechaza antes de tocar la base', async () => {
    await rechaza({ clientId: 19, mes: '2026-13' }, 400, 'mes de la placa')
    expect(comandasRepo.getClient).not.toHaveBeenCalled()
  })
})

describe('placa mensual: el costo unitario es el precio del servicio base', () => {
  it('lo toma del servicio base de la unidad', async () => {
    const r = await buildPlacaMensual({ clientId: 19, mes: '2026-10' })
    expect(comandasRepo.findClientService).toHaveBeenCalledWith(19, 'Comida Hospital')
    expect(r.costo).toBe(159)
    expect(await valor(r.buffer, 'AH9')).toBe(159)
  })

  it('una unidad con otro precio usa el suyo', async () => {
    comandasRepo.findClientService.mockResolvedValue({ name: 'Comida Hospital', price: 120 })
    const r = await buildPlacaMensual({ clientId: 19, mes: '2026-10' })
    expect(await valor(r.buffer, 'AH9')).toBe(120)
    expect(await valor(r.buffer, 'AI9')).toBe(r.total * 120)
  })

  it('🚨 sin servicio base NO se inventa un costo: 400 que dice dónde ponerlo', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...DUAL, charge_base_service: null })
    await rechaza({ clientId: 19, mes: '2026-10' }, 400, 'Configuración → Facturación')
  })

  it('el servicio base que ya no está en el catálogo, o sin precio, tampoco', async () => {
    comandasRepo.findClientService.mockResolvedValue(undefined)
    await rechaza({ clientId: 19, mes: '2026-10' }, 400, 'ya no está en el catálogo')
    comandasRepo.findClientService.mockResolvedValue({ name: 'Comida Hospital', price: 0 })
    await rechaza({ clientId: 19, mes: '2026-10' }, 400, 'no tiene precio')
  })
})

describe('placa mensual: las cifras', () => {
  it('suma cobros y comandas por día y el total sale del Excel', async () => {
    const r = await buildPlacaMensual({ clientId: 19, mes: '2026-10' })
    expect(await valor(r.buffer, 'M9')).toBe(2)          // 12 de octubre (columna M): 1 cobro + 1 comanda
    expect(await valor(r.buffer, 'Q9')).toBe(30)         // 16 de octubre (columna Q)
    expect(r.total).toBe(32)
    expect(await valor(r.buffer, 'AG9')).toBe(32)
    expect(await valor(r.buffer, 'AI9')).toBe(32 * 159)
    expect(r.filename).toBe('placa_mensual_2026-10.xlsx')
  })

  it('pide a la base el mes COMPLETO de esa unidad', async () => {
    await buildPlacaMensual({ clientId: 19, mes: '2026-02' })
    expect(repo.comprasPorDia).toHaveBeenCalledWith(19, '2026-02-01', '2026-02-28')
    expect(repo.comandasPorDia).toHaveBeenCalledWith(19, '2026-02-01', '2026-02-28')
  })

  it('un mes sin movimiento da una placa en ceros, no un error', async () => {
    repo.comprasPorDia.mockResolvedValue([]); repo.comandasPorDia.mockResolvedValue([])
    const r = await buildPlacaMensual({ clientId: 19, mes: '2026-10' })
    expect(r.total).toBe(0)
    expect(await valor(r.buffer, 'AI9')).toBe(0)
  })
})

/* ── REPORTE DETALLADO (UN DÍA) ─────────────────────────────────────────── */
const { buildPlacaDetallado } = require('./placa.service')

describe('placa detallado (un día)', () => {
  // Datos coherentes con los de arriba: 12-oct = 1 cobro (Desayuno) + 1 comanda
  beforeEach(() => {
    repo.comprasPorDia.mockResolvedValue([{ dia: new Date('2026-10-12T00:00:00Z'), n: 1 }])
    repo.comandasPorDia.mockResolvedValue([{ dia: new Date('2026-10-12T00:00:00Z'), n: 1 }])
    vi.spyOn(repo, 'charolasPorPiso').mockResolvedValue([
      { dia: new Date('2026-10-12T00:00:00Z'), meal: 'desayuno', piso: 'Planta Baja', dieta: 'Dieta normal', n: 1 },
    ])
    vi.spyOn(repo, 'racionesPorCantidad').mockResolvedValue([])
    vi.spyOn(repo, 'comprasPorDiaYServicio').mockResolvedValue([
      { dia: new Date('2026-10-12T00:00:00Z'), servicio: 'Desayuno', n: 1 },
    ])
  })

  it('genera el archivo con su nombre (lleva el DÍA) y su única hoja', async () => {
    const r = await buildPlacaDetallado({ clientId: 19, fecha: '2026-10-12' })
    expect(r.filename).toBe('placa_detallado_2026-10-12.xlsx')
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(r.buffer)
    expect(wb.worksheets.map(w => w.name)).toEqual(['Solicitud del día'])
  })

  it('🚨 CUADRA con el Reporte Mensual: mismo total del día y sin diferencia', async () => {
    const r = await buildPlacaDetallado({ clientId: 19, fecha: '2026-10-12' })
    expect(r.diasQueNoCuadran).toBe(0)
    expect(r.total).toBe(2)
  })

  it('avisa si NO cuadra (no lo esconde)', async () => {
    repo.charolasPorPiso.mockResolvedValue([])            // el detalle pierde la comanda
    const r = await buildPlacaDetallado({ clientId: 19, fecha: '2026-10-12' })
    expect(r.diasQueNoCuadran).toBe(1)
  })

  it('NO necesita costo: es un reporte de cantidades (funciona sin servicio base)', async () => {
    comandasRepo.getClient.mockResolvedValue({ ...DUAL, charge_base_service: null })
    await expect(buildPlacaDetallado({ clientId: 19, fecha: '2026-10-12' })).resolves.toBeTruthy()
  })

  it('🚨 pide a la base SOLO ese día, las cinco consultas', async () => {
    await buildPlacaDetallado({ clientId: 19, fecha: '2026-02-03' })
    for (const f of [repo.charolasPorPiso, repo.racionesPorCantidad, repo.comprasPorDiaYServicio, repo.comprasPorDia, repo.comandasPorDia])
      expect(f).toHaveBeenCalledWith(19, '2026-02-03', '2026-02-03')
  })

  it('🚨 las mismas reglas que la placa: Demo Company C, comedor solo y retail NO; sin unidad NO; día inválido NO', async () => {
    for (const unidad of [{ type: 'hospital', comanda_mode: 'detailed', uses_census: 1 }, { type: 'comedor' }, { type: 'retail' }]) {
      comandasRepo.getClient.mockResolvedValue({ ...DUAL, ...unidad })
      await rechaza2({ clientId: 2, fecha: '2026-10-12' }, 'Demo Simple y de las duales')
    }
    comandasRepo.getClient.mockResolvedValue(DUAL)
    await rechaza2({ clientId: null, fecha: '2026-10-12' }, 'Elige una unidad')
    for (const mala of ['2026-10', '2026-02-30', 'hoy', '', undefined]) await rechaza2({ clientId: 19, fecha: mala }, 'día del reporte')
    expect(repo.charolasPorPiso).not.toHaveBeenCalled()
  })
})

async function rechaza2(args, texto) {
  const e = await buildPlacaDetallado(args).then(() => null, x => x)
  expect(e, 'debió rechazar').toBeTruthy()
  expect(e.status).toBe(400)
  expect(e.message).toContain(texto)
}
