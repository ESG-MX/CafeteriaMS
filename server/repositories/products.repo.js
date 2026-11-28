// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de productos (retail) — única capa que habla SQL.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Dueño del producto (para verificar acceso por empresa)
const getClientIdOf = (id) =>
  db.getAsync('SELECT client_id FROM products WHERE id=?', [id])

// Catálogo de la tiendita (activos; includeInactive añade los desactivados)
const list = (clientId, includeInactive) =>
  db.allAsync(
    `SELECT id, client_id, name, description, category, price, stock, min_stock, tax_rate, active
     FROM products WHERE client_id=? ${includeInactive ? '' : 'AND active=1'} ORDER BY category, name`,
    [clientId])

const insert = (p) =>
  db.runAsync(
    `INSERT INTO products (client_id, name, description, category, price, stock, min_stock, tax_rate)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [p.client_id, p.name, p.description, p.category, p.price, p.stock, p.min_stock, p.tax_rate])

const update = (id, p) =>
  db.runAsync(
    `UPDATE products SET name=?, description=?, category=?, price=?, stock=?, min_stock=?, tax_rate=?, active=? WHERE id=?`,
    [p.name, p.description, p.category, p.price, p.stock, p.min_stock, p.tax_rate, p.active, id])

// Ajuste rápido de inventario (nunca deja stock negativo)
const adjustStock = (id, delta) =>
  db.runAsync(
    'UPDATE products SET stock = CASE WHEN stock + ? < 0 THEN 0 ELSE stock + ? END WHERE id=?',
    [delta, delta, id])

const getStock = (id) =>
  db.getAsync('SELECT stock FROM products WHERE id=?', [id])

// Borrado suave — conserva el producto por si hay pedidos que lo referencian
const softDelete = (id) =>
  db.runAsync('UPDATE products SET active=0 WHERE id=?', [id])

module.exports = { getClientIdOf, list, insert, update, adjustStock, getStock, softDelete }
