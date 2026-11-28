import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   IMPORTAR EL CATÁLOGO DE ALMACENES.

   El catálogo (data/whs_clients.json) es la fuente de verdad de tipo, grupo y
   estado de cada unidad. Pero una unidad 'comedor,hospital' es una decisión de
   el operador que EXTIENDE al catálogo: Demo Company E está en él como 'hospital' y además
   cobra comidas a su plantilla. Reimportar la dejaba en 'hospital' sin avisar,
   y con eso desaparecían Scanner, Empleados y Consumo de esa unidad.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { importWarehouses } = require('./importWarehouses.js')
const catalogo = require('../data/whs_clients.json')

const hospital = catalogo.find(c => c.type === 'hospital')
const comedor  = catalogo.find(c => c.type === 'comedor')

/* Base falsa: solo `objetivo` existe, con el tipo que se le diga; el resto del
   catálogo se inserta como nuevo. Devuelve las escrituras para inspeccionarlas. */
function baseCon(objetivo, tipoActual) {
  const escrituras = []
  return {
    CLIENTS_TABLE: 'clients',
    getAsync: vi.fn(async (_sql, [code]) =>
      code === objetivo.code ? { id: 5, type: tipoActual } : null),
    runAsync: vi.fn(async (sql, params) => {
      escrituras.push({ sql, params })
      return { lastID: 100 }
    }),
    escrituras,
  }
}

const actualizacion = (db) => db.escrituras.find(e => /^\s*UPDATE/i.test(e.sql))

describe('importWarehouses — el tipo de una unidad que ya existe', () => {
  it('el catálogo sigue mandando cuando la unidad NO incluye su tipo', async () => {
    const db = baseCon(hospital, 'comedor')
    await importWarehouses(db)
    expect(actualizacion(db).params[0]).toBe('hospital')
  })

  it('una unidad de otro tipo cualquiera también cede ante el catálogo', async () => {
    const db = baseCon(hospital, 'retail')
    await importWarehouses(db)
    expect(actualizacion(db).params[0]).toBe('hospital')
  })

  it('si ya es del tipo del catálogo, queda igual', async () => {
    const db = baseCon(hospital, 'hospital')
    await importWarehouses(db)
    expect(actualizacion(db).params[0]).toBe('hospital')
  })

  /* 🚨 El caso de Demo Company E: el catálogo dice 'hospital', la unidad es dual. */
  it('una unidad dual que incluye el tipo del catálogo CONSERVA su tipo', async () => {
    const db = baseCon(hospital, 'comedor,hospital')
    await importWarehouses(db)
    expect(actualizacion(db).params[0]).toBe('comedor,hospital')
  })

  it('también cuando el catálogo la tiene como comedor', async () => {
    const db = baseCon(comedor, 'comedor,hospital')
    await importWarehouses(db)
    expect(actualizacion(db).params[0]).toBe('comedor,hospital')
  })

  it('lo demás (grupo y estado) sí se sigue actualizando del catálogo', async () => {
    const db = baseCon(hospital, 'comedor,hospital')
    await importWarehouses(db)
    expect(actualizacion(db).params.slice(1, 3)).toEqual([hospital.group, hospital.state])
  })

  it('las unidades nuevas se insertan con el tipo del catálogo y sin UPDATE', async () => {
    const db = baseCon(hospital, 'hospital')
    const r = await importWarehouses(db)
    expect(r.updated).toBe(1)
    expect(r.created).toBe(catalogo.length - 1)
    const insertCom = db.escrituras.find(e => /INSERT INTO clients/i.test(e.sql) && e.params[1] === comedor.code)
    expect(insertCom.params[2]).toBe('comedor')
  })
})
