// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de orders (ventas retail / POS) — única capa que habla SQL.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')
const { diaLocal, joinCliente } = require('../lib/sqlDates')

const FECHA_LOCAL  = diaLocal('o.created_at')
const JOIN_CLIENTE = joinCliente('o')

const getClientTz   = (id) => db.getAsync('SELECT timezone_offset, close_time FROM clients WHERE id=?', [id])
const getClientName = (id) => db.getAsync('SELECT name FROM clients WHERE id=?', [id])

// Totales del día (hora local de la tiendita)
const dayTotalsRow = (clientId, off, date) =>
  db.getAsync(
    `SELECT COUNT(*) AS pedidos, SUM(o.total) AS total,
        SUM(CASE WHEN o.payment_method='efectivo' THEN o.total ELSE 0 END) AS efectivo,
        SUM(CASE WHEN o.payment_method='tarjeta'  THEN o.total ELSE 0 END) AS tarjeta
     FROM orders o
     WHERE o.client_id=? AND o.status<>'cancelado'
       AND CAST(DATEADD(HOUR, ?, o.created_at) AS DATE) = CAST(? AS DATE)`,
    [clientId, off, date])

const dayIvaRow = (clientId, off, date) =>
  db.getAsync(
    `SELECT SUM(oi.subtotal - oi.subtotal / (1.0 + oi.tax_rate / 100.0)) AS iva
     FROM order_items oi JOIN orders o ON oi.order_id = o.id
     WHERE o.client_id=? AND o.status<>'cancelado'
       AND CAST(DATEADD(HOUR, ?, o.created_at) AS DATE) = CAST(? AS DATE)`,
    [clientId, off, date])

// Corte de turno
const findShiftClose   = (clientId, date) =>
  db.getAsync('SELECT * FROM shift_closes WHERE client_id=? AND business_date=CAST(? AS DATE)', [clientId, date])
const findShiftCloseId = (clientId, date) =>
  db.getAsync('SELECT id FROM shift_closes WHERE client_id=? AND business_date=CAST(? AS DATE)', [clientId, date])
const insertShiftClose = (c) =>
  db.runAsync(
    `INSERT INTO shift_closes
      (client_id, business_date, closed_by, closed_by_name, total_orders, total_efectivo, total_tarjeta, total, iva, cash_counted, cash_diff)
     VALUES (?, CAST(? AS DATE), ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [c.clientId, c.date, c.closed_by, c.closed_by_name, c.pedidos, c.efectivo, c.tarjeta, c.total, c.iva, c.cash, c.diff])
const listCloses = (clientId) =>
  db.allAsync('SELECT TOP 60 * FROM shift_closes WHERE client_id=? ORDER BY business_date DESC', [clientId])

// Venta (POS)
const productForSale = (id, clientId) =>
  db.getAsync('SELECT name, stock FROM products WHERE id=? AND client_id=?', [id, clientId])
const insertOrder = (clientId, source, pm, total, requestId = null) =>
  db.runAsync(
    `INSERT INTO orders (client_id, status, source, payment_method, total, client_request_id)
     VALUES (?, 'pagado', ?, ?, ?, ?)`,
    [clientId, source, pm, total, requestId])

/* La venta que ya se registró con esa clave. Si existe, el reintento devuelve
   ESTA en vez de crear otra. */
const findByRequestId = (clientId, requestId) =>
  db.getAsync(
    `SELECT id, total, payment_method, created_at FROM orders
      WHERE client_id=? AND client_request_id=?`,
    [clientId, requestId])
const insertOrderItem = (orderId, it) =>
  db.runAsync(
    `INSERT INTO order_items (order_id, item_type, item_id, name, quantity, unit_price, subtotal, tax_rate)
     VALUES (?, 'product', ?, ?, ?, ?, ?, ?)`,
    [orderId, it.product_id, it.name, it.qty, it.price, it.sub, it.tax])
const decrementStock = (id, clientId, qty) =>
  db.runAsync(
    'UPDATE products SET stock = CASE WHEN stock - ? < 0 THEN 0 ELSE stock - ? END WHERE id=? AND client_id=?',
    [qty, qty, id, clientId])

// Historial de tickets (con líneas)
const listOrders = (clientId, from, to) => {
  let where = 'WHERE o.client_id=?'
  const params = [clientId]
  if (from) { where += ` AND ${FECHA_LOCAL} >= ?`; params.push(from) }
  if (to)   { where += ` AND ${FECHA_LOCAL} <= ?`; params.push(to) }
  return db.allAsync(
    `SELECT TOP 200 o.id, o.status, o.source, o.payment_method, o.total, o.created_at
     FROM orders o ${JOIN_CLIENTE} ${where} ORDER BY o.created_at DESC`, params)
}
const itemsForOrders = (ids) =>
  db.allAsync(
    `SELECT order_id, name, quantity, unit_price, subtotal, tax_rate FROM order_items
     WHERE order_id IN (${ids.map(() => '?').join(',')})`, ids)

// Agregados de ventas (excluye cancelados).
const aggregate = async (clientId, from, to) => {
  let where = "WHERE o.status <> 'cancelado'"
  const params = []
  if (clientId) { where += ' AND o.client_id=?';        params.push(clientId) }
  if (from)     { where += ` AND ${FECHA_LOCAL} >= ?`;  params.push(from) }
  if (to)       { where += ` AND ${FECHA_LOCAL} <= ?`;  params.push(to) }

  const byDay = await db.allAsync(
    `SELECT ${FECHA_LOCAL} AS dia, COUNT(*) AS pedidos, SUM(o.total) AS total
     FROM orders o ${JOIN_CLIENTE} ${where}
     GROUP BY ${FECHA_LOCAL} ORDER BY dia DESC`, params)
  const byPayment = await db.allAsync(
    `SELECT o.payment_method, COUNT(*) AS pedidos, SUM(o.total) AS total
     FROM orders o ${JOIN_CLIENTE} ${where} GROUP BY o.payment_method`, params)
  const byProduct = await db.allAsync(
    `SELECT oi.name, SUM(oi.quantity) AS cantidad, SUM(oi.subtotal) AS total
     FROM order_items oi JOIN orders o ON oi.order_id = o.id ${JOIN_CLIENTE} ${where}
     GROUP BY oi.name ORDER BY SUM(oi.subtotal) DESC`, params)
  const taxRow = await db.getAsync(
    `SELECT SUM(oi.subtotal) AS total,
            SUM(oi.subtotal - oi.subtotal / (1.0 + oi.tax_rate / 100.0)) AS iva
     FROM order_items oi JOIN orders o ON oi.order_id = o.id ${JOIN_CLIENTE} ${where}`, params)

  // Base e IVA separados por tasa (ver CLAUDE.md → Retail)
  const byTax = await db.allAsync(
    `SELECT oi.tax_rate,
            SUM(oi.subtotal) AS total,
            SUM(oi.subtotal / (1.0 + oi.tax_rate / 100.0)) AS base,
            SUM(oi.subtotal - oi.subtotal / (1.0 + oi.tax_rate / 100.0)) AS iva
     FROM order_items oi JOIN orders o ON oi.order_id = o.id ${JOIN_CLIENTE} ${where}
     GROUP BY oi.tax_rate ORDER BY oi.tax_rate DESC`, params)

  return { byDay, byPayment, byProduct, taxRow, byTax }
}

module.exports = {
  getClientTz, getClientName, dayTotalsRow, dayIvaRow,
  findShiftClose, findShiftCloseId, insertShiftClose, listCloses,
  productForSale, insertOrder, insertOrderItem, decrementStock, findByRequestId,
  listOrders, itemsForOrders, aggregate,
  FECHA_LOCAL,   // para pruebas
}
