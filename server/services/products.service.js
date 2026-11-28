// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de productos — reglas de negocio. No conoce req/res.
// Recibe `scope` (empresa a la que está limitado el usuario, o null para
// super_admin) para verificar acceso, y datos ya extraídos del request.
// ─────────────────────────────────────────────────────────────────────────
const repo = require('../repositories/products.repo')
const { taxOf } = require('../lib/tax')

const httpError = (status, message) => Object.assign(new Error(message), { status })

// Precio: > 0 y a lo sumo 3 enteros + 2 decimales (0.01 – 999.99)
function validPrice(v) {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 && n <= 999.99
}

// Verifica que el producto exista y que el usuario tenga acceso a su empresa.
// super_admin (scope null) puede gestionar cualquiera.
async function ensureOwned(id, scope) {
  const p = await repo.getClientIdOf(id)
  if (!p) throw httpError(404, 'Producto no encontrado')
  if (scope && p.client_id !== Number(scope)) throw httpError(403, 'Sin acceso a este producto')
  return p
}

// Normaliza el cuerpo a los valores que van a la BD
function normalize(body) {
  return {
    name:        (body.name || '').trim(),
    description: body.description || null,
    category:    body.category || null,
    price:       Number(body.price) || 0,
    stock:       Number(body.stock) || 0,
    min_stock:   Math.max(0, Number(body.min_stock) || 0),
    tax_rate:    taxOf(body.tax_rate),
  }
}

async function list({ clientId, includeInactive }) {
  if (!clientId) throw httpError(400, 'client_id requerido')
  return repo.list(clientId, includeInactive)
}

async function create({ clientId, body }) {
  if (!clientId) throw httpError(400, 'Empresa requerida')
  if (!body.name || !String(body.name).trim()) throw httpError(400, 'Nombre requerido')
  if (!validPrice(body.price)) throw httpError(400, 'El precio debe ser mayor a 0 (máx. 999.99)')
  const p = normalize(body)
  const r = await repo.insert({ client_id: clientId, ...p })
  return { id: r.lastID }
}

async function update({ id, scope, body }) {
  await ensureOwned(id, scope)
  if (!body.name || !String(body.name).trim()) throw httpError(400, 'Nombre requerido')
  if (!validPrice(body.price)) throw httpError(400, 'El precio debe ser mayor a 0 (máx. 999.99)')
  const p = normalize(body)
  await repo.update(id, { ...p, active: body.active ?? 1 })
  return { ok: true }
}

async function adjustStock({ id, scope, delta }) {
  await ensureOwned(id, scope)
  const d = Number(delta)
  if (!Number.isFinite(d)) throw httpError(400, 'delta inválido')
  await repo.adjustStock(id, d)
  const row = await repo.getStock(id)
  return { ok: true, stock: row.stock }
}

async function remove({ id, scope }) {
  await ensureOwned(id, scope)
  await repo.softDelete(id)
  return { ok: true }
}

module.exports = { list, create, update, adjustStock, remove, validPrice, taxOf }
