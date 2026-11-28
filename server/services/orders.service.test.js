import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* VENTAS DE RETAIL — es donde se mueve el dinero de la tiendita.
   Un error aquí no truena: cobra de más, vende sin stock o descuadra el corte.
   Mismo patrón que las demás pruebas de servidor: createRequire + spyOn sobre
   el repo real (vi.mock no intercepta los require() internos de un módulo CJS). */

const require = createRequire(import.meta.url)
const repo = require('../repositories/orders.repo')
const { createOrder, closeShift, getShift, aggregate } = require('./orders.service.js')

const TIENDA = { timezone_offset: -6, close_time: '22:00' }
const USER = { id: 3, username: 'cajero1' }

const TZ = -6
function relojLocal(hhmm, fecha = '2026-03-10') {
  const [h, m] = hhmm.split(':').map(Number)
  vi.setSystemTime(new Date(
    new Date(`${fecha}T00:00:00Z`).getTime() + (h * 60 + m) * 60_000 - TZ * 3_600_000))
}

const venta = (extra = {}) => ({
  payment_method: 'efectivo',
  items: [{ product_id: 5, name: 'Refresco', quantity: 2, unit_price: 18.5, tax_rate: 16 }],
  ...extra,
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  relojLocal('10:00')
  vi.spyOn(repo, 'getClientTz').mockResolvedValue(TIENDA)
  vi.spyOn(repo, 'findShiftCloseId').mockResolvedValue(null)
  vi.spyOn(repo, 'findShiftClose').mockResolvedValue(null)
  vi.spyOn(repo, 'productForSale').mockResolvedValue({ id: 5, name: 'Refresco', stock: 10 })
  vi.spyOn(repo, 'insertOrder').mockResolvedValue({ lastID: 900 })
  vi.spyOn(repo, 'findByRequestId').mockResolvedValue(null)
  vi.spyOn(repo, 'insertOrderItem').mockResolvedValue(undefined)
  vi.spyOn(repo, 'decrementStock').mockResolvedValue(undefined)
  vi.spyOn(repo, 'insertShiftClose').mockResolvedValue({ lastID: 77 })
  vi.spyOn(repo, 'dayTotalsRow').mockResolvedValue({ pedidos: 12, total: 1500, efectivo: 900, tarjeta: 600 })
  vi.spyOn(repo, 'dayIvaRow').mockResolvedValue({ iva: 206.9 })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

/* ── IDEMPOTENCIA DEL POS ─────────────────────────────────────────────────
   🚨 Retail NO tiene anti-duplicado: en comedor el servidor rechaza un cobro
   repetido dentro de 60 s, aquí no había nada. Con un timeout, el cajero ve
   "error" y vuelve a cobrar — y si la primera petición SÍ llegó, quedan dos
   ventas y el inventario descontado dos veces, con dinero de por medio.
   La caja manda una clave por INTENTO y la repite al reintentar.          */
describe('idempotencia de la venta', () => {
  const conClave = (id) => venta({ client_request_id: id })

  it('la clave se guarda con la venta', async () => {
    await createOrder(1, conClave('abc-123'))
    expect(repo.insertOrder).toHaveBeenCalledWith(1, 'pos', 'efectivo', 37, 'abc-123')
  })

  /* El reintento devuelve LA MISMA venta: ni se inserta otra, ni se vuelve a
     descontar inventario. */
  it('un reintento con la misma clave no crea otra venta', async () => {
    repo.findByRequestId.mockResolvedValue({ id: 900, total: 37 })
    const r = await createOrder(1, conClave('abc-123'))

    expect(r).toMatchObject({ id: 900, total: 37, duplicada: true })
    expect(repo.insertOrder).not.toHaveBeenCalled()
    expect(repo.insertOrderItem).not.toHaveBeenCalled()
    expect(repo.decrementStock).not.toHaveBeenCalled()
  })

  // `duplicada` deja que la pantalla lo diga en vez de anunciar una venta nueva
  it('marca el resultado como duplicado', async () => {
    repo.findByRequestId.mockResolvedValue({ id: 900, total: 37 })
    expect((await createOrder(1, conClave('k'))).duplicada).toBe(true)
    repo.findByRequestId.mockResolvedValue(null)
    expect((await createOrder(1, conClave('k'))).duplicada).toBeUndefined()
  })

  /* La clave es POR EMPRESA: dos tienditas pueden generar la misma sin que una
     bloquee la venta de la otra. */
  it('se busca acotada a la empresa', async () => {
    await createOrder(3, conClave('xyz'))
    expect(repo.findByRequestId).toHaveBeenCalledWith(3, 'xyz')
  })

  it.each([[''], ['   '], [null], [undefined], [42], [{}]])(
    'sin clave válida (%s) se registra normal', async (v) => {
      await createOrder(1, venta({ client_request_id: v }))
      expect(repo.findByRequestId).not.toHaveBeenCalled()
      expect(repo.insertOrder).toHaveBeenCalledWith(1, 'pos', 'efectivo', 37, null)
    })

  // Entra en un índice único: no puede desbordar la columna
  it('una clave larguísima se recorta a 64', async () => {
    await createOrder(1, conClave('x'.repeat(200)))
    const clave = repo.insertOrder.mock.calls[0][4]
    expect(clave).toHaveLength(64)
  })

  /* Pick & Go inserta ventas por su cuenta y NO manda clave. Debe seguir
     funcionando: por eso la columna es NULL y el índice va filtrado. */
  it('una venta de Pick & Go sin clave pasa igual', async () => {
    await createOrder(1, venta({ source: 'pickandgo' }))
    expect(repo.insertOrder).toHaveBeenCalledWith(1, 'pickandgo', 'efectivo', 37, null)
  })
})

describe('registrar una venta', () => {
  it('cobra cantidad × precio', async () => {
    const r = await createOrder(1, venta())
    expect(r.total).toBe(37)   // 2 × 18.50
    expect(repo.insertOrder).toHaveBeenCalledWith(1, 'pos', 'efectivo', 37, null)
  })

  it('suma varias líneas sin arrastrar centavos', async () => {
    const r = await createOrder(1, venta({ items: [
      { product_id: 5, name: 'A', quantity: 3, unit_price: 10.1, tax_rate: 16 },
      { product_id: 5, name: 'B', quantity: 1, unit_price: 0.7,  tax_rate: 0 },
    ] }))
    expect(r.total).toBe(31)   // 30.30 + 0.70
  })

  it('descuenta el inventario de cada línea', async () => {
    await createOrder(1, venta())
    expect(repo.decrementStock).toHaveBeenCalledWith(5, 1, 2)
  })

  it('NO vende más de lo que hay en stock', async () => {
    repo.productForSale.mockResolvedValue({ id: 5, name: 'Refresco', stock: 1 })
    await expect(createOrder(1, venta()))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('quedan 1') })
    expect(repo.insertOrder).not.toHaveBeenCalled()
  })

  it('valida el stock ANTES de insertar nada', async () => {
    // Si validara sobre la marcha, un carrito con dos productos podría dejar el
    // pedido a medias: cobrado el primero y sin el segundo.
    repo.productForSale
      .mockResolvedValueOnce({ id: 5, name: 'A', stock: 10 })
      .mockResolvedValueOnce({ id: 6, name: 'B', stock: 0 })
    await expect(createOrder(1, venta({ items: [
      { product_id: 5, name: 'A', quantity: 1, unit_price: 10 },
      { product_id: 6, name: 'B', quantity: 1, unit_price: 10 },
    ] }))).rejects.toMatchObject({ status: 409 })
    expect(repo.insertOrder).not.toHaveBeenCalled()
    expect(repo.decrementStock).not.toHaveBeenCalled()
  })

  it('rechaza un producto de otra tiendita', async () => {
    repo.productForSale.mockResolvedValue(null)
    await expect(createOrder(1, venta())).rejects.toMatchObject({ status: 400 })
  })

  it('exige empresa y al menos un producto', async () => {
    await expect(createOrder(null, venta())).rejects.toMatchObject({ status: 400 })
    await expect(createOrder(1, venta({ items: [] }))).rejects.toMatchObject({ status: 400 })
  })

  it('un método de pago inventado cae a efectivo', async () => {
    await createOrder(1, venta({ payment_method: 'bitcoin' }))
    expect(repo.insertOrder).toHaveBeenCalledWith(1, 'pos', 'efectivo', expect.any(Number), null)
  })

  /* 🚨 Una tasa inválida o ausente cae en 16 %, NO en 0 %. Con el cero, la
     línea se registraba exenta y el IVA de esa venta se reportaba en ceros:
     el cliente pagó igual, pero el impuesto recaudado no quedaba declarado. */
  it('una tasa de IVA fuera del catálogo cae en 16 %, no en exento', async () => {
    for (const mala of [21, 'abc', null, undefined, '']) {
      repo.insertOrderItem.mockClear()
      await createOrder(1, venta({ items: [
        { product_id: 5, name: 'A', quantity: 1, unit_price: 10, tax_rate: mala },
      ] }))
      expect(repo.insertOrderItem, `tasa ${JSON.stringify(mala)}`)
        .toHaveBeenCalledWith(900, expect.objectContaining({ tax: 16 }))
    }
  })

  // Un 0 u 8 elegidos a propósito sí se respetan (alimentos básicos)
  it('respeta las tasas válidas del catálogo', async () => {
    for (const tasa of [0, 8, 16]) {
      repo.insertOrderItem.mockClear()
      await createOrder(1, venta({ items: [
        { product_id: 5, name: 'A', quantity: 1, unit_price: 10, tax_rate: tasa },
      ] }))
      expect(repo.insertOrderItem, `tasa ${tasa}`)
        .toHaveBeenCalledWith(900, expect.objectContaining({ tax: tasa }))
    }
  })

  it('congela la tasa por línea (histórico), no la del producto de hoy', async () => {
    await createOrder(1, venta())
    expect(repo.insertOrderItem).toHaveBeenCalledWith(900, expect.objectContaining({ tax: 16 }))
  })
})

/* ── Turno cerrado ────────────────────────────────────────────────────────
   Es el candado que evita que una venta caiga en un corte ya entregado. */
describe('turno cerrado', () => {
  it('rechaza vender si ya hubo corte manual', async () => {
    repo.findShiftCloseId.mockResolvedValue(1)
    await expect(createOrder(1, venta()))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('ya fue cerrado') })
  })

  it('rechaza vender pasada la hora de cierre', async () => {
    relojLocal('22:30')
    await expect(createOrder(1, venta()))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('22:00') })
  })

  it('en el minuto exacto del cierre ya no vende', async () => {
    relojLocal('22:00')
    await expect(createOrder(1, venta())).rejects.toMatchObject({ status: 409 })
  })

  it('un minuto antes todavía vende', async () => {
    relojLocal('21:59')
    await expect(createOrder(1, venta())).resolves.toBeTruthy()
  })

  it('respeta la hora configurada por la tiendita, no las 22:00 fijas', async () => {
    repo.getClientTz.mockResolvedValue({ ...TIENDA, close_time: '18:00' })
    relojLocal('19:00')
    await expect(createOrder(1, venta()))
      .rejects.toMatchObject({ message: expect.stringContaining('18:00') })
  })
})

describe('corte de turno', () => {
  it('calcula la diferencia entre lo contado y lo esperado', async () => {
    const r = await closeShift(USER, { cash_counted: 850 }, 1)
    expect(r.efectivo).toBe(900)
    expect(r.cash_counted).toBe(850)
    expect(r.cash_diff).toBe(-50)   // faltante
  })

  it('un sobrante queda positivo', async () => {
    const r = await closeShift(USER, { cash_counted: 925.5 }, 1)
    expect(r.cash_diff).toBe(25.5)
  })

  it('congela los totales del día, incluido el IVA', async () => {
    const r = await closeShift(USER, { cash_counted: 900 }, 1)
    expect(r).toMatchObject({ pedidos: 12, total: 1500, tarjeta: 600, iva: 206.9 })
  })

  it('no se puede cortar dos veces el mismo día', async () => {
    repo.findShiftCloseId.mockResolvedValue(55)
    await expect(closeShift(USER, { cash_counted: 900 }, 1))
      .rejects.toMatchObject({ status: 409, message: expect.stringContaining('ya tiene corte') })
    expect(repo.insertShiftClose).not.toHaveBeenCalled()
  })

  it('un conteo negativo se normaliza a 0, no resta de más', async () => {
    const r = await closeShift(USER, { cash_counted: -100 }, 1)
    expect(r.cash_counted).toBe(0)
    expect(r.cash_diff).toBe(-900)
  })

  it('guarda quién cerró', async () => {
    await closeShift(USER, { cash_counted: 900 }, 1)
    expect(repo.insertShiftClose).toHaveBeenCalledWith(
      expect.objectContaining({ closed_by: 3, closed_by_name: 'cajero1' }))
  })

  it('exige empresa', async () => {
    await expect(closeShift(USER, {}, null)).rejects.toMatchObject({ status: 400 })
  })
})

describe('estado del turno', () => {
  it('un día pasado siempre sale cerrado', async () => {
    const r = await getShift(1, '2026-03-09')
    expect(r.closed).toBe(true)
  })

  it('un día futuro sale abierto', async () => {
    const r = await getShift(1, '2026-03-11')
    expect(r.closed).toBe(false)
  })

  it('hoy antes de la hora sale abierto y sin cierre automático', async () => {
    const r = await getShift(1, '2026-03-10')
    expect(r).toMatchObject({ closed: false, auto_closed: false, close_time: '22:00' })
  })

  it('hoy pasada la hora sale cerrado y marcado como automático', async () => {
    relojLocal('23:00')
    const r = await getShift(1, '2026-03-10')
    expect(r).toMatchObject({ closed: true, auto_closed: true })
  })
})

describe('desglose de IVA', () => {
  it('el subtotal es el total menos el IVA (precios con IVA incluido)', async () => {
    vi.spyOn(repo, 'aggregate').mockResolvedValue({
      byDay: [], byPayment: [], byProduct: [],
      taxRow: { total: 1160, iva: 160 },
    })
    const { taxes } = await aggregate(1, '2026-03-01', '2026-03-31')
    expect(taxes).toMatchObject({ total: 1160, iva: 160, subtotal: 1000 })
  })

  /* 🚨 El rango del reporte se filtra por el día LOCAL de la tiendita.
     `orders.created_at` se guarda en UTC: con el corte a las 22:00, las ventas
     de las últimas 4 horas caían en el día siguiente del reporte, aunque el
     corte de turno (que sí usa el offset) las contara en el día correcto. */
  it('el reporte usa el día de la tiendita, no el UTC del servidor', () => {
    expect(repo.FECHA_LOCAL).toContain('DATEADD(HOUR')
    expect(repo.FECHA_LOCAL).toContain('ISNULL(c.timezone_offset, -6)')
    expect(repo.FECHA_LOCAL).not.toMatch(/CAST\(\s*o\.created_at\s+AS DATE\s*\)/)
  })

  /* Desglose por tasa: la declaración pide base e impuesto de cada una.
     Se redondea a 2 decimales para que el Excel no arrastre centésimas. */
  it('separa base e IVA por cada tasa', async () => {
    vi.spyOn(repo, 'aggregate').mockResolvedValue({
      byDay: [], byPayment: [], byProduct: [],
      taxRow: { total: 1200, iva: 137.93 },
      byTax: [
        { tax_rate: 16, total: 1000, base: 862.0689, iva: 137.9310 },
        { tax_rate: 0,  total: 200,  base: 200,      iva: 0 },
      ],
    })
    const { taxes } = await aggregate(1, '2026-03-01', '2026-03-31')

    expect(taxes.byRate).toEqual([
      { rate: 16, base: 862.07, iva: 137.93, total: 1000 },
      { rate: 0,  base: 200,    iva: 0,      total: 200  },
    ])
  })

  it('sin ventas no truena ni devuelve NaN', async () => {
    vi.spyOn(repo, 'aggregate').mockResolvedValue({
      byDay: [], byPayment: [], byProduct: [], taxRow: null,
    })
    const { taxes } = await aggregate(1, '2026-03-01', '2026-03-31')
    expect(taxes).toMatchObject({ total: 0, iva: 0, subtotal: 0 })
    expect(taxes.byRate).toEqual([])   // sin tasas, no una lista indefinida
  })
})
