import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   Los vales de FORÁNEOS pertenecen a los reportes de COMEDOR, no a los de hospital.
   Es una pareja de consultas: lo que `comandas.repo` excluye lo incluye `purchases.repo`,
   con el MISMO concepto (`lib/vales.CONCEPTO_FORANEOS`). Si una se desvía, un reporte los
   pierde o los factura dos veces, y ninguna otra prueba lo vería: aquí se fija el SQL.
───────────────────────────────────────────────────────────────────────── */
const require = createRequire(import.meta.url)
const db = require('../db')
const comandasRepo = require('./comandas.repo')
const purchasesRepo = require('./purchases.repo')
const { CONCEPTO_FORANEOS } = require('../lib/vales')

let sqls
beforeEach(() => {
  sqls = []
  vi.spyOn(db, 'allAsync').mockImplementation(async (sql, params) => { sqls.push({ sql, params }); return [] })
})
afterEach(() => vi.restoreAllMocks())

const ultima = () => sqls[sqls.length - 1]

describe('reportes de HOSPITAL: excluyen a los foráneos', () => {
  it.each([
    ['reportRows (Cierre de Comandas)', () => comandasRepo.reportRows({ clientId: 5, from: '2026-10-01', to: '2026-10-31' })],
    ['detailRows (Detallado)',          () => comandasRepo.detailRows({ clientId: 5, from: '2026-10-01', to: '2026-10-31' })],
    ['billingRows (Facturación)',       () => comandasRepo.billingRows({ clientId: 5, from: '2026-10-01', to: '2026-10-31' })],
  ])('%s', async (_, correr) => {
    await correr()
    const { sql, params } = ultima()
    expect(sql).toMatch(/bulk_concept IS NULL OR \S*bulk_concept <> \?/)
    expect(params[0]).toBe(CONCEPTO_FORANEOS)
    expect(params.slice(1)).toEqual([5, '2026-10-01', '2026-10-31'])   // el resto de los filtros sigue igual
  })

  it('🚨 solo excluye FORÁNEOS: las colaciones y Hermanos/Residentes (también por cantidad) se quedan', async () => {
    await comandasRepo.billingRows({})
    expect(ultima().sql).not.toMatch(/bulk_qty/)         // no filtra por «es por cantidad», sino por el concepto
    expect(CONCEPTO_FORANEOS).toBe('Foráneos')
  })

  it('una fila SIN concepto (NULL: casi todas) no se pierde', async () => {
    await comandasRepo.detailRows({})
    expect(ultima().sql).toContain('c.bulk_concept IS NULL OR')
  })
})

describe('reportes de COMEDOR: incluyen a los foráneos', () => {
  it('foraneosRows trae SOLO el concepto de foráneos, con su cargo y su folio', async () => {
    await purchasesRepo.foraneosRows({ clientId: 5, from: '2026-10-01', to: '2026-10-31' })
    const { sql, params } = ultima()
    expect(sql).toContain('c.bulk_concept = ?')
    expect(sql).toContain('LEFT JOIN comanda_services')   // sin cargo no desaparece: sale «Sin servicio asignar»
    expect(sql).toContain('LEFT JOIN vales')
    expect(params).toEqual([CONCEPTO_FORANEOS, 5, '2026-10-01', '2026-10-31'])
  })

  it('se filtra por la fecha del SERVICIO (un DATE), no por la hora de captura', async () => {
    await purchasesRepo.foraneosRows({ from: '2026-10-01', to: '2026-10-31' })
    const { sql } = ultima()
    expect(sql).toContain('c.service_date >= CAST(? AS DATE)')
    expect(sql).not.toMatch(/CAST\([^)]*created_at AS DATE\)/)
  })

  it('sin empresa ni fechas no agrega filtros', async () => {
    await purchasesRepo.foraneosRows({})
    expect(ultima().params).toEqual([CONCEPTO_FORANEOS])
  })
})

/* Cocina (opt-in): no recibe los vales de foráneos. Comandas, Dashboard y Vales siguen leyendo todo. */
describe('lista de COCINA: sinForaneos es opt-in', () => {
  it('con sinForaneos excluye el concepto, con el mismo valor que los reportes', async () => {
    await comandasRepo.listComandas(5, '2026-10-23', { sinForaneos: true })
    const { sql, params } = ultima()
    expect(sql).toMatch(/bulk_concept IS NULL OR c\.bulk_concept <> \?/)
    expect(params).toEqual([5, '2026-10-23', CONCEPTO_FORANEOS])
  })

  it('🚨 sin la opción NO filtra nada: la lista del día es la de siempre', async () => {
    await comandasRepo.listComandas(5, '2026-10-23')
    const { sql, params } = ultima()
    expect(sql).not.toMatch(/bulk_concept <>/)   // el SELECT sí nombra la columna; el WHERE no
    expect(params).toEqual([5, '2026-10-23'])
  })

  it('solo excluye foráneos: colaciones y Hermanos/Residentes siguen en Cocina', async () => {
    await comandasRepo.listComandas(5, '2026-10-23', { sinForaneos: true })
    expect(ultima().sql).not.toMatch(/bulk_qtys*(IS|=|<>)/)   // no filtra por «es por cantidad»
  })
})
