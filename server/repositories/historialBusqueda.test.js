import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* El buscador del Historial de Comandas también encuentra por VALE: su folio y quien lo autorizó.
   El WHERE lo comparten la página y el conteo, y los dos necesitan el LEFT JOIN a `vales`: sin él, el
   conteo truena en cuanto alguien busca algo (y el "1–100 de N" deja de coincidir con la lista). */
const require = createRequire(import.meta.url)
const db = require('../db')
const repo = require('./comandas.repo')

let pedidas
beforeEach(() => {
  pedidas = []
  vi.spyOn(db, 'allAsync').mockImplementation(async (sql, params) => { pedidas.push({ sql, params }); return [] })
  vi.spyOn(db, 'getAsync').mockImplementation(async (sql, params) => { pedidas.push({ sql, params }); return { total: 0 } })
})
afterEach(() => vi.restoreAllMocks())

describe('historial de comandas: búsqueda por vale', () => {
  it('la página busca también por folio y por quien autorizó el vale', async () => {
    await repo.historyRows({ clientId: 19, q: 'V00002' }, 0)
    const { sql, params } = pedidas[0]
    expect(sql).toContain('v.folio')
    expect(sql).toContain('c.vale_authorized_by')
    expect(params.filter(p => p === '%V00002%')).toHaveLength(6)   // paciente, área, dieta, cama/piso, folio, autorizó
  })

  it('🚨 el conteo lleva el MISMO join a vales que la página (si no, truena al buscar)', async () => {
    await repo.historyCount({ clientId: 19, q: 'V00002' })
    const { sql, params } = pedidas[0]
    expect(sql).toContain('LEFT JOIN vales v ON v.id = c.vale_id')
    expect(sql).toContain('v.folio')
    expect(params).toEqual([19, ...Array(6).fill('%V00002%')])
  })

  it('sin texto no agrega la condición de búsqueda', async () => {
    await repo.historyCount({ clientId: 19 })
    expect(pedidas[0].sql).not.toContain('v.folio')
    expect(pedidas[0].params).toEqual([19])
  })
})

/* «Tipo» del historial (solo duales): Hospital = todo menos los vales de FORÁNEOS; Foráneos = solo ellos.
   Usa el mismo concepto que separa los reportes (lib/vales.CONCEPTO_FORANEOS). */
describe('historial de comandas: filtro por tipo (Hospital / Foráneos)', () => {
  const { CONCEPTO_FORANEOS } = require('../lib/vales')

  it('«Hospital» (sin_foraneos) EXCLUYE a los foráneos y no pierde las filas sin concepto', async () => {
    await repo.historyCount({ clientId: 19, tipo: 'sin_foraneos' })
    const { sql, params } = pedidas[0]
    expect(sql).toContain('c.bulk_concept IS NULL OR c.bulk_concept <> ?')
    expect(params).toEqual([19, CONCEPTO_FORANEOS])
  })

  it('foraneos trae SOLO a los foráneos', async () => {
    await repo.historyCount({ clientId: 19, tipo: 'foraneos' })
    const { sql, params } = pedidas[0]
    expect(sql).toContain('c.bulk_concept = ?')
    expect(params).toEqual([19, CONCEPTO_FORANEOS])
  })

  it('🚨 las colaciones y Hermanos/Residentes (también por cantidad) cuentan como hospital', async () => {
    await repo.historyRows({ clientId: 19, tipo: 'sin_foraneos' }, 0)
    expect(pedidas[0].sql).not.toMatch(/bulk_qty\s*(IS|=|<>)/)   // se filtra por el concepto, no por «es por cantidad»
  })

  it('sin tipo, o con uno desconocido, no filtra', async () => {
    await repo.historyCount({ clientId: 19 })
    await repo.historyCount({ clientId: 19, tipo: 'otro' })
    expect(pedidas.every(p => !p.sql.includes('bulk_concept'))).toBe(true)
    expect(pedidas.every(p => p.params.length === 1)).toBe(true)
  })
})
