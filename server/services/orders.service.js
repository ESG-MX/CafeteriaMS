// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de orders (ventas retail) — reglas de negocio. No conoce req/res.
// Recibe clientId ya resuelto y datos del request.
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/orders.repo')
const { taxOf } = require('../lib/tax')
const { claveDe } = require('../lib/idempotencia')

const httpError = (status, message) => Object.assign(new Error(message), { status })

// ── Helpers de tiempo (hora local de la tiendita) ──
const { todayInTz, nowHHMM, isValidDate: validDate, TZ_DEFAULT } = require('../lib/dates')

// Totales del día (en la hora local de la tiendita)
async function dayTotals(clientId, date, off) {
  const row    = await repo.dayTotalsRow(clientId, off, date)
  const ivaRow = await repo.dayIvaRow(clientId, off, date)
  return {
    pedidos:  Number(row?.pedidos || 0),
    total:    +(Number(row?.total || 0)).toFixed(2),
    efectivo: +(Number(row?.efectivo || 0)).toFixed(2),
    tarjeta:  +(Number(row?.tarjeta || 0)).toFixed(2),
    iva:      +(Number(ivaRow?.iva || 0)).toFixed(2),
  }
}

// Estado del turno de HOY: cerrado si ya hay corte manual o ya pasó la hora.
async function shiftStatus(clientId) {
  const c = await repo.getClientTz(clientId)
  const off = c?.timezone_offset ?? TZ_DEFAULT
  const closeTime = c?.close_time || '22:00'
  const today = todayInTz(off)
  const nowT = nowHHMM(off)
  const manual = await repo.findShiftCloseId(clientId, today)
  return { off, closeTime, today, nowT, manual: !!manual, autoClosed: nowT >= closeTime, closed: !!manual || nowT >= closeTime }
}

// Agregados de ventas + desglose de IVA (precios con IVA incluido)
async function aggregate(clientId, from, to) {
  const { byDay, byPayment, byProduct, taxRow, byTax } = await repo.aggregate(clientId, from, to)
  const total = Number(taxRow?.total || 0)
  const iva   = Number(taxRow?.iva || 0)
  const taxes = {
    total: +total.toFixed(2), iva: +iva.toFixed(2), subtotal: +(total - iva).toFixed(2),
    // Desglose por tasa, para que la declaración no se arme a mano
    byRate: (byTax || []).map(r => ({
      rate:  Number(r.tax_rate),
      base:  +Number(r.base  || 0).toFixed(2),
      iva:   +Number(r.iva   || 0).toFixed(2),
      total: +Number(r.total || 0).toFixed(2),
    })),
  }
  return { byDay, byPayment, byProduct, taxes }
}

// Registra una venta: valida turno + inventario, crea pedido + líneas y descuenta stock.

async function createOrder(clientId, body) {
  const { payment_method, items, source } = body
  if (!clientId) throw httpError(400, 'Empresa requerida')

  /* 🚨 Reintento del cajero tras un timeout: si esa venta YA se registró, se
     devuelve la misma en vez de crear otra. Sin esto, acortar el timeout del
     POS cambiaría una espera molesta por ventas duplicadas y doble descuento de
     inventario — en comedor el anti-duplicado de 60 s protege, aquí no había
     nada. `duplicada` deja que la pantalla lo diga en vez de anunciar una venta
     nueva que no ocurrió. */
  const requestId = claveDe(body.client_request_id)
  if (requestId) {
    const ya = await repo.findByRequestId(clientId, requestId)
    if (ya) return { id: ya.id, total: ya.total, duplicada: true }
  }
  if (!Array.isArray(items) || items.length === 0) throw httpError(400, 'Agrega al menos un producto')
  const pm = ['efectivo', 'tarjeta'].includes(payment_method) ? payment_method : 'efectivo'

  // Turno cerrado → no se registran más ventas de hoy
  const st = await shiftStatus(clientId)
  if (st.closed) throw httpError(409, st.manual
    ? 'El turno de hoy ya fue cerrado. No se pueden registrar más ventas.'
    : `La tiendita cerró su turno (hora de cierre ${st.closeTime}). No se registran ventas hasta mañana.`)

  let total = 0
  const clean = items.map(it => {
    const qty   = Math.max(1, Number(it.quantity) || 1)
    const price = Number(it.unit_price) || 0
    const sub   = +(qty * price).toFixed(2)
    const tax   = taxOf(it.tax_rate)   // ausente o inválido → 16 %, no 0 %
    total += sub
    return { product_id: it.product_id || null, name: it.name, qty, price, sub, tax }
  })
  total = +total.toFixed(2)

  // Validar inventario: no vender más de lo que hay en stock
  for (const it of clean) {
    if (!it.product_id) continue
    const p = await repo.productForSale(it.product_id, clientId)
    if (!p) throw httpError(400, 'Producto no encontrado en esta tiendita')
    if (it.qty > p.stock) throw httpError(409, `Inventario insuficiente de "${p.name}": quedan ${p.stock}`)
  }

  const r = await repo.insertOrder(clientId, source === 'pickandgo' ? 'pickandgo' : 'pos', pm, total, requestId)
  const orderId = r.lastID

  for (const it of clean) {
    await repo.insertOrderItem(orderId, it)
    if (it.product_id) await repo.decrementStock(it.product_id, clientId, it.qty)
  }
  return { id: orderId, total }
}

// Historial de tickets con sus líneas (para reimprimir)
async function listHistory(clientId, from, to) {
  const orders = await repo.listOrders(clientId, from, to)
  if (orders.length === 0) return []
  const ids = orders.map(o => o.id)
  const items = await repo.itemsForOrders(ids)
  const byOrder = {}
  items.forEach(it => { (byOrder[it.order_id] = byOrder[it.order_id] || []).push(it) })
  return orders.map(o => ({ ...o, items: byOrder[o.id] || [] }))
}

// Estado del turno + totales del día (para el corte y el POS)
async function getShift(clientId, dateParam) {
  const c = await repo.getClientTz(clientId)
  const off = c?.timezone_offset ?? TZ_DEFAULT
  const closeTime = c?.close_time || '22:00'
  const today = todayInTz(off)
  const nowT = nowHHMM(off)
  const date = validDate(dateParam) ? dateParam : today
  const record = await repo.findShiftClose(clientId, date)
  const totals = await dayTotals(clientId, date, off)
  // Días pasados: cerrados. Hoy: cerrado si hay corte o ya pasó la hora. Futuro: abierto.
  const closed = date < today ? true : date > today ? false : (!!record || nowT >= closeTime)
  return {
    date, today, close_time: closeTime, now_local: nowT,
    closed, auto_closed: date === today && !record && nowT >= closeTime,
    record: record || null, totals,
  }
}

// Cierra el turno del día con conteo de efectivo
async function closeShift(user, body, clientId) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  const c = await repo.getClientTz(clientId)
  const off = c?.timezone_offset ?? TZ_DEFAULT
  const date = validDate(body.date) ? body.date : todayInTz(off)
  const existing = await repo.findShiftCloseId(clientId, date)
  if (existing) throw httpError(409, 'Ese día ya tiene corte cerrado.')

  const t = await dayTotals(clientId, date, off)
  const cash = Math.max(0, Number(body.cash_counted) || 0)
  const diff = +(cash - t.efectivo).toFixed(2)
  const r = await repo.insertShiftClose({
    clientId, date, closed_by: user.id, closed_by_name: user.username,
    pedidos: t.pedidos, efectivo: t.efectivo, tarjeta: t.tarjeta, total: t.total, iva: t.iva, cash, diff,
  })
  return { id: r.lastID, business_date: date, ...t, cash_counted: cash, cash_diff: diff }
}

async function listCloses(clientId) {
  return repo.listCloses(clientId)
}

module.exports = { aggregate, createOrder, listHistory, getShift, closeShift, listCloses }
