// ─────────────────────────────────────────────────────────────────────────
// ROUTE de productos — capa HTTP delgada. Lógica en services/products.service,
// SQL en repositories/products.repo.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/products.service')

router.use(auth)

const fail = (res, e) => responderError(res, e)

// Resuelve la empresa: admin_empresa → su empresa (token); super_admin → la del query/body
const resolveClient = (req, fromBody = false) =>
  scopeClient(req) || (fromBody ? req.body.client_id : req.query.client_id) || null

// GET /api/products?client_id=X  — catálogo (activos; ?all=1 incluye inactivos)
router.get('/', requireFeature(F.PRODUCTOS, F.POS), async (req, res) => {
  try {
    res.json(await service.list({ clientId: resolveClient(req), includeInactive: !!req.query.all }))
  } catch (e) { fail(res, e) }
})

router.post('/', requireFeature(F.PRODUCTOS), async (req, res) => {
  try {
    res.json(await service.create({ clientId: resolveClient(req, true), body: req.body }))
  } catch (e) { fail(res, e) }
})

router.put('/:id', requireFeature(F.PRODUCTOS), async (req, res) => {
  try {
    res.json(await service.update({ id: req.params.id, scope: scopeClient(req), body: req.body }))
  } catch (e) { fail(res, e) }
})

// Ajuste rápido de inventario (sumar/restar stock sin abrir el producto completo)
router.put('/:id/stock', requireFeature(F.PRODUCTOS), async (req, res) => {
  try {
    res.json(await service.adjustStock({ id: req.params.id, scope: scopeClient(req), delta: req.body.delta }))
  } catch (e) { fail(res, e) }
})

// Borrado suave
router.delete('/:id', requireFeature(F.PRODUCTOS), async (req, res) => {
  try {
    res.json(await service.remove({ id: req.params.id, scope: scopeClient(req) }))
  } catch (e) { fail(res, e) }
})

module.exports = router
