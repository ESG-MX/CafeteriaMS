const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const db      = require('../db')
const { auth, adminOnly } = require('../middleware/auth')

router.use(auth)

// Quién puede gestionar las dietas de una unidad: super_admin (cualquiera) o el
// admin_empresa de esa misma unidad — pero solo si la unidad tiene encendida la
// bandera `manages_diets`. Sin ella, un cliente estandarizado podría crearse una
// dieta propia y salirse del catálogo global (el picker usa fallback: propias si
// tiene, si no globales). La bandera la prende super_admin desde Clientes.
// El catálogo GLOBAL (client_id NULL) sigue siendo exclusivo de super_admin.
async function canManage(req, clientId) {
  if (req.user.role === 'super_admin') return true
  if (req.user.role !== 'admin_empresa') return false
  if (Number(req.user.client_id) !== Number(clientId)) return false
  const c = await db.getAsync(`SELECT manages_diets FROM ${db.CLIENTS_TABLE} WHERE id=?`, [clientId])
  return !!c?.manages_diets
}

// GET /api/diets
//   ?client_id=X            → dietas propias de esa unidad (para administrarlas)
//   ?client_id=X&fallback=1 → propias si tiene; si no, las globales (picker de comanda)
//   sin client_id           → catálogo global (legado)
router.get('/', async (req, res) => {
  const onlyActive = req.query.all ? '' : 'AND active=1'
  const clientId = req.query.client_id
  try {
    if (clientId) {
      const own = await db.allAsync(
        `SELECT id, name, active, client_id FROM diets WHERE client_id=? ${onlyActive} ORDER BY name`, [clientId])
      if (own.length || !req.query.fallback) return res.json(own)
      // fallback: la unidad no tiene propias → usar globales
      const global = await db.allAsync(
        `SELECT id, name, active, client_id FROM diets WHERE client_id IS NULL ${onlyActive} ORDER BY name`, [])
      return res.json(global)
    }
    const rows = await db.allAsync(
      `SELECT id, name, active, client_id FROM diets WHERE client_id IS NULL ${onlyActive} ORDER BY name`, [])
    res.json(rows)
  } catch (e) { responderError(res, e) }
})

// Crear dieta. Con client_id → propia de esa unidad; sin él → global (solo super_admin).
router.post('/', async (req, res) => {
  const name = (req.body.name || '').trim()
  const clientId = req.body.client_id || null
  if (!name) return res.status(400).json({ error: 'Nombre requerido' })
  try {
    // Dentro del try: canManage consulta la BD y puede lanzar
    if (clientId ? !(await canManage(req, clientId)) : req.user.role !== 'super_admin')
      return res.status(403).json({ error: 'Sin permiso para gestionar estas dietas' })
    const r = await db.runAsync('INSERT INTO diets (name, client_id) VALUES (?, ?)', [name, clientId])
    res.json({ id: r.lastID, name })
  } catch (e) { responderError(res, e, 400) }
})

router.put('/:id', async (req, res) => {
  const name = (req.body.name || '').trim()
  if (!name) return res.status(400).json({ error: 'Nombre requerido' })
  try {
    const d = await db.getAsync('SELECT client_id FROM diets WHERE id=?', [req.params.id])
    if (!d) return res.status(404).json({ error: 'Dieta no encontrada' })
    if (d.client_id ? !(await canManage(req, d.client_id)) : req.user.role !== 'super_admin')
      return res.status(403).json({ error: 'Sin permiso' })
    await db.runAsync('UPDATE diets SET name=?, active=? WHERE id=?', [name, req.body.active ?? 1, req.params.id])
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

// Borrado suave — conserva la dieta por si hay comandas que la referencian
router.delete('/:id', async (req, res) => {
  try {
    const d = await db.getAsync('SELECT client_id FROM diets WHERE id=?', [req.params.id])
    if (!d) return res.status(404).json({ error: 'Dieta no encontrada' })
    if (d.client_id ? !(await canManage(req, d.client_id)) : req.user.role !== 'super_admin')
      return res.status(403).json({ error: 'Sin permiso' })
    await db.runAsync('UPDATE diets SET active=0 WHERE id=?', [req.params.id])
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

module.exports = router
