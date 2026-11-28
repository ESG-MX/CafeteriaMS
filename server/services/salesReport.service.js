// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de reporte de ventas (retail) — arma el Excel. No conoce req/res.
// Devuelve { buffer, filename }. Registro de builders para agregar formatos.
// El estilo (encabezado, secciones, tablas) sale de lib/excelBrand.js.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')
const { toYmd } = require('../lib/dates')
const repo    = require('../repositories/orders.repo')
const orders  = require('./orders.service')
const { encabezado, tituloSeccion, tabla, crearSh, brandOf, WHITE, GRAY1 }
  = require('../lib/excelBrand')

const MONEDA = '"$"#,##0.00'

// Builder "retail": ventas por día / producto / método de pago + desglose de IVA.
async function buildRetailReport({ clientId, from, to }) {
  const { byDay, byPayment, byProduct, taxes } = await orders.aggregate(clientId, from, to)

  let companyName = 'Todas'
  if (clientId) {
    const c = await repo.getClientName(clientId)
    companyName = c?.name || '—'
  }
  const grandQty   = byDay.reduce((s, d) => s + Number(d.pedidos), 0)
  const grandTotal = byDay.reduce((s, d) => s + Number(d.total), 0)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Ventas')
  const COLS = 4
  const b  = brandOf()          // retail usa la identidad del operador
  const sh = crearSh()

  encabezado(ws, { cols: COLS, cliente: companyName, from, to, titulo: 'Reporte de ventas — retail' })

  // ── Por día ──
  tituloSeccion(ws, 'VENTAS POR DÍA', COLS)
  tabla(ws, {
    headers: ['Día', 'Pedidos', 'Total', ''],
    aligns:  ['left', 'center', 'right', 'center'],
    formatos: [null, null, MONEDA, null],
    filas: byDay.map(d => [toYmd(d.dia), Number(d.pedidos), Number(d.total), '']),
    total: ['TOTAL', grandQty, grandTotal, ''],
    acento: [2],                       // el importe del total, resaltado
  })
  ws.addRow([]).height = 8

  // ── Por producto ──
  tituloSeccion(ws, 'VENTAS POR PRODUCTO', COLS)
  tabla(ws, {
    headers: ['Producto', 'Cantidad', 'Total', ''],
    aligns:  ['left', 'center', 'right', 'center'],
    formatos: [null, null, MONEDA, null],
    filas: byProduct.map(p => [p.name, Number(p.cantidad), Number(p.total), '']),
  })
  ws.addRow([]).height = 8

  // ── Por método de pago ──
  tituloSeccion(ws, 'POR MÉTODO DE PAGO', COLS)
  tabla(ws, {
    headers: ['Método', 'Pedidos', 'Total', ''],
    aligns:  ['left', 'center', 'right', 'center'],
    formatos: [null, null, MONEDA, null],
    filas: byPayment.map(p => [p.payment_method || '—', `${Number(p.pedidos)} pedidos`, Number(p.total), '']),
  })
  ws.addRow([]).height = 8

  /* ── Desglose de IVA ──
     Los precios ya lo llevan incluido, así que la base se DESPEJA, no se suma
     encima. Va POR TASA: la declaración pide base e impuesto de cada una, y con
     una sola cifra revuelta había que separarlas a mano. */
  tituloSeccion(ws, 'DESGLOSE DE IVA', COLS)
  tabla(ws, {
    headers: ['Tasa', 'Base gravable', 'IVA', 'Total'],
    aligns:  ['left', 'right', 'right', 'right'],
    formatos: [null, MONEDA, MONEDA, MONEDA],
    filas: (taxes.byRate || []).map(t => [`${t.rate}%`, t.base, t.iva, t.total]),
  })

  // Totales generales: deben cuadrar con la suma de la tabla de arriba
  ;[['Subtotal (sin IVA)', taxes.subtotal], ['IVA', taxes.iva], ['Total (con IVA)', taxes.total]]
    .forEach(([lbl, val]) => {
      const r = ws.addRow([lbl, '', val, ''])
      ws.mergeCells(r.number, 1, r.number, 2)
      const esTotal = lbl.startsWith('Total')
      sh(ws.getCell(r.number, 1), esTotal ? b.seccion : GRAY1, true, esTotal ? WHITE : b.titulo, 10, 'right')
      const t = ws.getCell(r.number, 3)
      sh(t, esTotal ? b.acento : GRAY1, true, esTotal ? WHITE : b.titulo, 10, 'right')
      t.numFmt = MONEDA
    })

  ws.columns = [{ width: 26 }, { width: 16 }, { width: 16 }, { width: 8 }]

  const buffer = await wb.xlsx.writeBuffer()
  return { buffer, filename: 'reporte_ventas.xlsx' }
}

// Registro de builders de reporte de ventas (estrategias por formato/cliente a futuro)
const SALES_REPORT_BUILDERS = { retail: buildRetailReport }

async function buildSalesReport({ template = 'retail', ...params }) {
  const build = SALES_REPORT_BUILDERS[template] || SALES_REPORT_BUILDERS.retail
  return build(params)
}

module.exports = { buildSalesReport, SALES_REPORT_BUILDERS }
