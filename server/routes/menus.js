const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const db      = require('../db')
const { auth, scopeClient, exigirEmpresa } = require('../middleware/auth')

// Esta ruta no tiene guard de feature: se acota SOLO por empresa, así que un usuario
// sin empresa (que no sea super_admin) no puede pasar (ver exigirEmpresa).
router.use(auth, exigirEmpresa)

function resolveClient(req, fromBody = false) {
  return scopeClient(req) || (fromBody ? req.body.client_id : req.query.client_id) || null
}

async function ownedOr403(req, res) {
  const m = await db.getAsync('SELECT client_id FROM daily_menus WHERE id=?', [req.params.id])
  if (!m) { res.status(404).json({ error: 'Menú no encontrado' }); return null }
  const scoped = scopeClient(req)
  if (scoped && m.client_id !== Number(scoped)) {
    res.status(403).json({ error: 'Sin acceso a este menú' }); return null
  }
  return m
}

// GET /api/menus?client_id=X&date=YYYY-MM-DD  — menús de una fecha (default hoy)
router.get('/', async (req, res) => {
  const clientId = resolveClient(req)
  if (!clientId) return res.status(400).json({ error: 'client_id requerido' })
  try {
    const params = [clientId]
    let q = `SELECT id, client_id, service_date, name, description, price, available
             FROM daily_menus WHERE client_id=?`
    if (req.query.date) { q += ' AND service_date = CAST(? AS DATE)'; params.push(req.query.date) }
    q += ' ORDER BY service_date DESC, name'
    res.json(await db.allAsync(q, params))
  } catch (e) { responderError(res, e) }
})

router.post('/', async (req, res) => {
  const clientId = resolveClient(req, true)
  const { service_date, name, description, price } = req.body
  if (!clientId) return res.status(400).json({ error: 'Empresa requerida' })
  if (!service_date) return res.status(400).json({ error: 'Fecha requerida' })
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nombre requerido' })
  try {
    const r = await db.runAsync(
      `INSERT INTO daily_menus (client_id, service_date, name, description, price)
       VALUES (?, CAST(? AS DATE), ?, ?, ?)`,
      [clientId, service_date, name.trim(), description || null, Number(price) || 0]
    )
    res.json({ id: r.lastID })
  } catch (e) { responderError(res, e, 400) }
})

router.put('/:id', async (req, res) => {
  try {
    if (!await ownedOr403(req, res)) return
    const { service_date, name, description, price, available } = req.body
    if (!name || !String(name).trim()) return res.status(400).json({ error: 'Nombre requerido' })
    await db.runAsync(
      `UPDATE daily_menus SET service_date=CAST(? AS DATE), name=?, description=?, price=?, available=? WHERE id=?`,
      [service_date, name.trim(), description || null, Number(price) || 0, available ?? 1, req.params.id]
    )
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

router.delete('/:id', async (req, res) => {
  try {
    if (!await ownedOr403(req, res)) return
    await db.runAsync('DELETE FROM daily_menu_options WHERE daily_menu_id=?', [req.params.id])
    await db.runAsync('DELETE FROM daily_menus WHERE id=?', [req.params.id])
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

// ── Opciones del menú (desglose por tiempo: plato fuerte, guarnición…) ──
// Pick & Go LEE esta tabla; CafeteriaMS la administra. Borrado lógico (active=0).
// course = texto controlado por la UI ('plato_fuerte'|'guarnicion'|'postre'|…).
// Verifica que el menú sea de la empresa del usuario antes de tocar sus opciones
async function menuOwnedOr403(req, res) {
  const m = await db.getAsync('SELECT client_id FROM daily_menus WHERE id=?', [req.params.id])
  if (!m) { res.status(404).json({ error: 'Menú no encontrado' }); return null }
  const scoped = scopeClient(req)
  if (scoped && m.client_id !== Number(scoped)) {
    res.status(403).json({ error: 'Sin acceso a este menú' }); return null
  }
  return m
}

// GET /api/menus/:id/options — todas (?all=1) o solo activas
router.get('/:id/options', async (req, res) => {
  try {
    if (!await menuOwnedOr403(req, res)) return
    const onlyActive = req.query.all ? '' : 'AND active=1'
    const rows = await db.allAsync(
      `SELECT id, daily_menu_id, course, name, sort, active
       FROM daily_menu_options WHERE daily_menu_id=? ${onlyActive}
       ORDER BY course, sort, name`,
      [req.params.id]
    )
    res.json(rows)
  } catch (e) { responderError(res, e) }
})

router.post('/:id/options', async (req, res) => {
  try {
    if (!await menuOwnedOr403(req, res)) return
    const course = String(req.body.course || '').trim()
    const name   = String(req.body.name || '').trim()
    if (!course) return res.status(400).json({ error: 'Tiempo (course) requerido' })
    if (!name)   return res.status(400).json({ error: 'Nombre requerido' })
    const r = await db.runAsync(
      'INSERT INTO daily_menu_options (daily_menu_id, course, name, sort) VALUES (?, ?, ?, ?)',
      [req.params.id, course, name, Number(req.body.sort) || 0]
    )
    res.json({ id: r.lastID })
  } catch (e) { responderError(res, e, 400) }
})

router.put('/:id/options/:optId', async (req, res) => {
  try {
    if (!await menuOwnedOr403(req, res)) return
    // La opción debe pertenecer a este menú
    const opt = await db.getAsync('SELECT daily_menu_id FROM daily_menu_options WHERE id=?', [req.params.optId])
    if (!opt || opt.daily_menu_id !== Number(req.params.id))
      return res.status(404).json({ error: 'Opción no encontrada' })
    const course = String(req.body.course || '').trim()
    const name   = String(req.body.name || '').trim()
    if (!course || !name) return res.status(400).json({ error: 'Tiempo y nombre requeridos' })
    await db.runAsync(
      'UPDATE daily_menu_options SET course=?, name=?, sort=?, active=? WHERE id=?',
      [course, name, Number(req.body.sort) || 0, req.body.active ?? 1, req.params.optId]
    )
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

// Borrado lógico — conserva el histórico de pedidos
router.delete('/:id/options/:optId', async (req, res) => {
  try {
    if (!await menuOwnedOr403(req, res)) return
    await db.runAsync(
      'UPDATE daily_menu_options SET active=0 WHERE id=? AND daily_menu_id=?',
      [req.params.optId, req.params.id]
    )
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

module.exports = router
