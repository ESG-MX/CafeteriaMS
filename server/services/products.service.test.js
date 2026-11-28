import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   PRODUCTOS (retail).

   Aquí el dato que se congela es el IVA: `order_items.tax_rate` copia la tasa
   del producto al vender, así que una tasa mal guardada se arrastra a todos
   los tickets futuros y al desglose fiscal del reporte de ventas.

   Ver el patrón createRequire en comandas.service.test.js.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/products.repo')
const svc = require('./products.service.js')

const CLIENTE = 1
const bueno = (extra = {}) => ({ name: 'Refresco', price: 20, ...extra })

beforeEach(() => {
  vi.spyOn(repo, 'getClientIdOf').mockResolvedValue({ client_id: CLIENTE })
  vi.spyOn(repo, 'list').mockResolvedValue([])
  vi.spyOn(repo, 'insert').mockResolvedValue({ lastID: 3 })
  vi.spyOn(repo, 'update').mockResolvedValue(undefined)
  vi.spyOn(repo, 'adjustStock').mockResolvedValue(undefined)
  vi.spyOn(repo, 'getStock').mockResolvedValue({ stock: 5 })
  vi.spyOn(repo, 'softDelete').mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

// ── IVA ──────────────────────────────────────────────────────────────────
describe('tasa de IVA', () => {
  it('acepta solo 16, 8 y 0', () => {
    expect(svc.taxOf(16)).toBe(16)
    expect(svc.taxOf(8)).toBe(8)
    expect(svc.taxOf(0)).toBe(0)
  })

  // Una tasa fuera del catálogo cae en 16, la general.
  it('un valor fuera del catálogo cae en 16', () => {
    for (const v of [undefined, 'x', 5, 15.5, -8, 100])
      expect(svc.taxOf(v), `valor ${v}`).toBe(16)
  })

  /* 🚨 Un campo VACÍO no es tasa cero. `Number(null)` y `Number('')` dan 0, que
     sí está en el catálogo, así que antes se colaban como exento y la venta se
     reportaba sin IVA. Ausente → 16 %. */
  it('un valor vacío cae en 16 %, no en tasa cero', () => {
    for (const v of [null, undefined, '', '   ', false, true])
      expect(svc.taxOf(v), `valor ${JSON.stringify(v)}`).toBe(16)
  })

  // Pero un 0 elegido a propósito sí se respeta (alimentos básicos)
  it('un cero explícito se conserva', () => {
    expect(svc.taxOf(0)).toBe(0)
    expect(svc.taxOf('0')).toBe(0)
  })

  it('acepta la tasa como texto (viene de un <select>)', () => {
    expect(svc.taxOf('8')).toBe(8)
    expect(svc.taxOf('0')).toBe(0)
  })
})

// ── Precio ───────────────────────────────────────────────────────────────
describe('validación de precio', () => {
  it('exige mayor a cero', () => {
    for (const v of [0, -1, '0'])
      expect(svc.validPrice(v), `precio ${v}`).toBe(false)
  })

  it('tope de 999.99', () => {
    expect(svc.validPrice(999.99)).toBe(true)
    expect(svc.validPrice(1000)).toBe(false)
  })

  it('rechaza lo que no es número', () => {
    for (const v of [undefined, null, '', 'abc', NaN, Infinity])
      expect(svc.validPrice(v), `precio ${v}`).toBe(false)
  })

  it('acepta el precio como texto', () => {
    expect(svc.validPrice('20.50')).toBe(true)
  })
})

// ── Alta ─────────────────────────────────────────────────────────────────
describe('alta de producto', () => {
  it('exige empresa, nombre y precio válido', async () => {
    await expect(svc.create({ clientId: null, body: bueno() })).rejects.toMatchObject({ status: 400 })
    await expect(svc.create({ clientId: CLIENTE, body: bueno({ name: '   ' }) })).rejects.toMatchObject({ status: 400 })
    await expect(svc.create({ clientId: CLIENTE, body: bueno({ price: 0 }) })).rejects.toMatchObject({ status: 400 })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('guarda con IVA 16 por defecto', async () => {
    await svc.create({ clientId: CLIENTE, body: bueno() })
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({
      client_id: CLIENTE, name: 'Refresco', price: 20, tax_rate: 16,
    }))
  })

  it('recorta el nombre', async () => {
    await svc.create({ clientId: CLIENTE, body: bueno({ name: '  Refresco  ' }) })
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ name: 'Refresco' }))
  })

  it('los opcionales vacíos quedan en NULL', async () => {
    await svc.create({ clientId: CLIENTE, body: bueno() })
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({
      description: null, category: null,
    }))
  })

  // El mínimo alimenta la alerta de inventario bajo; en negativo nunca dispararía
  it('el stock mínimo nunca es negativo', async () => {
    await svc.create({ clientId: CLIENTE, body: bueno({ min_stock: -5 }) })
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ min_stock: 0 }))
  })

  it('el stock sin especificar arranca en 0', async () => {
    await svc.create({ clientId: CLIENTE, body: bueno() })
    expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ stock: 0 }))
  })

  it('devuelve el id creado', async () => {
    expect(await svc.create({ clientId: CLIENTE, body: bueno() })).toEqual({ id: 3 })
  })
})

// ── Aislamiento entre empresas ───────────────────────────────────────────
describe('un producto de otra empresa no se toca', () => {
  // Con llaves: un beforeEach que DEVUELVE algo hace que Vitest lo tome como
  // función de limpieza, y el doble no queda aplicado durante la prueba.
  beforeEach(() => { repo.getClientIdOf.mockResolvedValue({ client_id: 99 }) })

  it('editar da 403', async () => {
    await expect(svc.update({ id: 3, scope: CLIENTE, body: bueno() })).rejects.toMatchObject({ status: 403 })
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('ajustar inventario da 403', async () => {
    await expect(svc.adjustStock({ id: 3, scope: CLIENTE, delta: 5 })).rejects.toMatchObject({ status: 403 })
    expect(repo.adjustStock).not.toHaveBeenCalled()
  })

  it('borrar da 403', async () => {
    await expect(svc.remove({ id: 3, scope: CLIENTE })).rejects.toMatchObject({ status: 403 })
    expect(repo.softDelete).not.toHaveBeenCalled()
  })

  it('super_admin (scope null) sí puede', async () => {
    await expect(svc.remove({ id: 3, scope: null })).resolves.toEqual({ ok: true })
  })
})

describe('producto inexistente', () => {
  it('da 404, no 403', async () => {
    repo.getClientIdOf.mockResolvedValue(undefined)
    await expect(svc.remove({ id: 3, scope: CLIENTE })).rejects.toMatchObject({ status: 404 })
  })
})

// ── Edición ──────────────────────────────────────────────────────────────
describe('edición', () => {
  it('vuelve a validar nombre y precio', async () => {
    await expect(svc.update({ id: 3, scope: CLIENTE, body: bueno({ name: '' }) }))
      .rejects.toMatchObject({ status: 400 })
    await expect(svc.update({ id: 3, scope: CLIENTE, body: bueno({ price: 1500 }) }))
      .rejects.toMatchObject({ status: 400 })
  })

  it('conserva activo si no se manda', async () => {
    await svc.update({ id: 3, scope: CLIENTE, body: bueno() })
    expect(repo.update).toHaveBeenCalledWith(3, expect.objectContaining({ active: 1 }))
  })

  it('permite desactivar', async () => {
    await svc.update({ id: 3, scope: CLIENTE, body: bueno({ active: 0 }) })
    expect(repo.update).toHaveBeenCalledWith(3, expect.objectContaining({ active: 0 }))
  })
})

// ── Inventario ───────────────────────────────────────────────────────────
describe('ajuste de inventario', () => {
  it('rechaza un delta que no es número', async () => {
    for (const d of ['abc', undefined, NaN])
      await expect(svc.adjustStock({ id: 3, scope: CLIENTE, delta: d }), `delta ${d}`)
        .rejects.toMatchObject({ status: 400 })
  })

  // `Number(null)` es 0: el ajuste pasa pero no mueve el inventario
  it('un delta nulo se toma como cero', async () => {
    await expect(svc.adjustStock({ id: 3, scope: CLIENTE, delta: null })).resolves.toBeTruthy()
    expect(repo.adjustStock).toHaveBeenCalledWith(3, 0)
  })

  it('acepta negativos (una merma descuenta)', async () => {
    await svc.adjustStock({ id: 3, scope: CLIENTE, delta: -2 })
    expect(repo.adjustStock).toHaveBeenCalledWith(3, -2)
  })

  it('devuelve el stock resultante', async () => {
    repo.getStock.mockResolvedValue({ stock: 12 })
    expect(await svc.adjustStock({ id: 3, scope: CLIENTE, delta: 7 })).toEqual({ ok: true, stock: 12 })
  })
})

// ── Listado ──────────────────────────────────────────────────────────────
describe('listado', () => {
  it('exige empresa', async () => {
    await expect(svc.list({ clientId: null })).rejects.toMatchObject({ status: 400 })
  })

  it('por defecto solo trae los activos', async () => {
    await svc.list({ clientId: CLIENTE })
    expect(repo.list).toHaveBeenCalledWith(CLIENTE, undefined)

    await svc.list({ clientId: CLIENTE, includeInactive: true })
    expect(repo.list).toHaveBeenLastCalledWith(CLIENTE, true)
  })
})

// ── Borrado ──────────────────────────────────────────────────────────────
describe('borrado', () => {
  // Suave a propósito: los pedidos viejos referencian el producto
  it('es suave, no elimina la fila', async () => {
    await svc.remove({ id: 3, scope: CLIENTE })
    expect(repo.softDelete).toHaveBeenCalledWith(3)
  })
})
