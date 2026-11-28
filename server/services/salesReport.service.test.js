import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* ─────────────────────────────────────────────────────────────────────────
   REPORTE DE VENTAS (retail).

   ⚠️ Misma trampa que en los reportes de hospital: `mssql` devuelve las
   columnas SQL `DATE` como objetos Date, NO como texto. Los dobles de aquí la
   imitan a propósito — con strings, un `String(d).slice(0,10)` daría verde en
   la prueba y en el Excel saldría "Sat Jul 25". Ya pasó en este reporte.

   Ver el patrón createRequire en comandas.service.test.js.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo   = require('../repositories/orders.repo')
const orders = require('./orders.service')
const { buildSalesReport, SALES_REPORT_BUILDERS } = require('./salesReport.service.js')

// Como las entrega el driver: DATE → Date a medianoche UTC
const fecha = ymd => new Date(`${ymd}T00:00:00.000Z`)

const AGREGADO = {
  byDay: [
    { dia: fecha('2026-07-25'), pedidos: 3, total: 150 },
    { dia: fecha('2026-07-26'), pedidos: 2, total: 90 },
  ],
  byProduct: [
    { name: 'Refresco', cantidad: 4, total: 80 },
    { name: 'Sándwich', cantidad: 3, total: 160 },
  ],
  byPayment: [
    { payment_method: 'efectivo', pedidos: 4, total: 200 },
    { payment_method: 'tarjeta',  pedidos: 1, total: 40 },
  ],
  /* Cifras internamente consistentes: las bases y los IVA por tasa suman los
     totales generales. Hay una prueba que lo verifica — si el fixture miente,
     las demás pruebas del desglose no valdrían nada. */
  taxes: {
    subtotal: 212.41, iva: 27.59, total: 240,
    byRate: [
      { rate: 16, base: 172.41, iva: 27.59, total: 200 },   // 200 / 1.16
      { rate: 0,  base: 40,     iva: 0,     total: 40  },
    ],
  },
}

beforeEach(() => {
  vi.spyOn(orders, 'aggregate').mockResolvedValue(AGREGADO)
  vi.spyOn(repo, 'getClientName').mockResolvedValue({ name: 'Tiendita Centro' })
})
afterEach(() => vi.restoreAllMocks())

async function abrir(buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  return wb.worksheets[0]
}

// Busca la fila cuya primera celda coincide exactamente
const filaCon = (ws, texto) => {
  let out = null
  ws.eachRow(r => { if (!out && String(r.getCell(1).value ?? '').trim() === texto) out = r })
  return out
}
const valores = (ws) => {
  const out = []
  ws.eachRow(r => out.push(r.values.map(v => (v && v.result !== undefined ? v.result : v))))
  return out
}

describe('generación del archivo', () => {
  it('devuelve un xlsx con el nombre esperado', async () => {
    const { buffer, filename } = await buildSalesReport({ clientId: 1, from: '2026-07-01', to: '2026-07-31' })
    expect(filename).toBe('reporte_ventas.xlsx')
    expect(await abrir(buffer)).toBeTruthy()
  })

  it('pide el agregado con la empresa y el período recibidos', async () => {
    await buildSalesReport({ clientId: 7, from: '2026-07-01', to: '2026-07-31' })
    expect(orders.aggregate).toHaveBeenCalledWith(7, '2026-07-01', '2026-07-31')
  })

  it('un formato desconocido cae en el de retail', async () => {
    const { filename } = await buildSalesReport({ template: 'no-existe', clientId: 1 })
    expect(filename).toBe('reporte_ventas.xlsx')
    expect(Object.keys(SALES_REPORT_BUILDERS)).toContain('retail')
  })
})

/* El encabezado lo arma lib/excelBrand.js (ago-2026): razón social en la fila 1,
   unidad en la 2, título en la 3 y período en la 4. Antes era una fila
   "Unidad: X | Período: Y" propia de este reporte. */
describe('encabezado', () => {
  it('firma el operador arriba y la unidad debajo', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    expect(ws.getCell(1, 1).value).toMatch(/CAFETERIA MS DEMO/)
    expect(ws.getCell(2, 1).value).toBe('TIENDITA CENTRO')
  })

  it('sin empresa dice "Todas" y no consulta el nombre', async () => {
    const { buffer } = await buildSalesReport({ clientId: null })
    const ws = await abrir(buffer)
    expect(ws.getCell(2, 1).value).toBe('TODAS')
    expect(repo.getClientName).not.toHaveBeenCalled()
  })

  it('si la empresa no existe, muestra un guion', async () => {
    repo.getClientName.mockResolvedValue(null)
    const { buffer } = await buildSalesReport({ clientId: 99 })
    const ws = await abrir(buffer)
    expect(ws.getCell(2, 1).value).toBe('—')
  })

  it('un período sin fechas lo dice, en vez de dejar guiones sueltos', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    expect(ws.getCell(4, 1).value).toBe('Período: todo el histórico')
  })

  it('con fechas muestra el rango', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1, from: '2026-08-01', to: '2026-08-31' })
    const ws = await abrir(buffer)
    expect(ws.getCell(4, 1).value).toMatch(/2026-08-01.*2026-08-31/)
  })
})

describe('ventas por día', () => {
  /* 🚨 La regresión que ya ocurrió: la fecha se imprimía como "Sat Jul 25"
     porque el driver entrega un Date y se le aplicaba String().slice(). */
  it('la fecha sale como AAAA-MM-DD, no como texto de Date', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    const fila = filaCon(ws, '2026-07-25')

    expect(fila, 'no se encontró la fila del 2026-07-25').toBeTruthy()
    expect(fila.getCell(2).value).toBe(3)
    expect(fila.getCell(3).value).toBe(150)
  })

  it('el total suma los pedidos y el monto de todos los días', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    const total = filaCon(ws, 'TOTAL')

    expect(total.getCell(2).value).toBe(5)     // 3 + 2
    expect(total.getCell(3).value).toBe(240)   // 150 + 90
  })

  it('sin ventas el total queda en cero y no truena', async () => {
    orders.aggregate.mockResolvedValue({
      byDay: [], byProduct: [], byPayment: [], taxes: { subtotal: 0, iva: 0, total: 0 },
    })
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    const total = filaCon(ws, 'TOTAL')

    expect(total.getCell(2).value).toBe(0)
    expect(total.getCell(3).value).toBe(0)
  })
})

describe('ventas por producto', () => {
  it('lista cada producto con su cantidad y monto', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    const fila = filaCon(ws, 'Sándwich')

    expect(fila.getCell(2).value).toBe(3)
    expect(fila.getCell(3).value).toBe(160)
  })
})

describe('métodos de pago', () => {
  it('muestra cada método con su conteo de pedidos', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    const fila = filaCon(ws, 'efectivo')

    expect(fila.getCell(2).value).toBe('4 pedidos')
    expect(fila.getCell(3).value).toBe(200)
  })

  it('un pago sin método se muestra con guion', async () => {
    orders.aggregate.mockResolvedValue({
      ...AGREGADO, byPayment: [{ payment_method: null, pedidos: 1, total: 10 }],
    })
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const ws = await abrir(buffer)
    expect(filaCon(ws, '—')).toBeTruthy()
  })
})

describe('desglose de IVA', () => {
  // Los precios llevan IVA incluido: el subtotal se DESPEJA, no se suma encima
  it('imprime subtotal, IVA y total tal como los calcula el agregado', async () => {
    const { buffer } = await buildSalesReport({ clientId: 1 })
    const filas = valores(await abrir(buffer))

    const buscar = txt => filas.find(f => String(f[1] ?? '').trim() === txt)
    expect(buscar('Subtotal (sin IVA)')[3]).toBe(212.41)
    expect(buscar('IVA')[3]).toBe(27.59)
    expect(buscar('Total (con IVA)')[3]).toBe(240)
  })

  it('el subtotal más el IVA da el total', async () => {
    const { subtotal, iva, total } = AGREGADO.taxes
    expect(+(subtotal + iva).toFixed(2)).toBe(total)
  })

  /* 🚨 El desglose POR TASA es lo que hace posible el cuadre: la declaración
     pide base e impuesto de cada tasa, no una cifra revuelta. */
  it('lista una fila por tasa con su base e impuesto', async () => {
    const filas = valores(await abrir((await buildSalesReport({ clientId: 1 })).buffer))
    const buscar = txt => filas.find(f => String(f[1] ?? '').trim() === txt)

    const t16 = buscar('16%')
    expect(t16, 'no se encontró la fila del 16%').toBeTruthy()
    expect(t16[2]).toBe(172.41)   // base gravable
    expect(t16[3]).toBe(27.59)    // IVA
    expect(t16[4]).toBe(200)      // total con IVA

    const t0 = buscar('0%')
    expect(t0[3]).toBe(0)         // la tasa cero no genera impuesto
  })

  it('las bases y los IVA por tasa suman los totales generales', async () => {
    const { byRate, subtotal, iva } = AGREGADO.taxes
    expect(+byRate.reduce((s, r) => s + r.base, 0).toFixed(2)).toBe(subtotal)
    expect(+byRate.reduce((s, r) => s + r.iva, 0).toFixed(2)).toBe(iva)
  })

  it('sin desglose por tasa no truena (agregado viejo)', async () => {
    orders.aggregate.mockResolvedValue({ ...AGREGADO, taxes: { subtotal: 0, iva: 0, total: 0 } })
    const { buffer } = await buildSalesReport({ clientId: 1 })
    expect(await abrir(buffer)).toBeTruthy()
  })
})
