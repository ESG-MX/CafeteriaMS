// ─────────────────────────────────────────────────────────────────────────
// ROUTE de orders (ventas retail) — capa HTTP delgada. Lógica en
// services/orders.service, Excel en services/salesReport.service, SQL en
// repositories/orders.repo.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { auth } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/orders.service')
const report  = require('../services/salesReport.service')

router.use(auth)

const fail = (res, e) => responderError(res, e)

// Lecturas: admin_empresa → su empresa (token); super_admin → query (o todas)
const resolveClient = (req) =>
  req.user.role === 'super_admin'
    ? (req.query.client_id ? Number(req.query.client_id) : null)
    : req.user.client_id

// Escrituras: super_admin manda client_id en el body
const writeClient = (req) =>
  req.user.role === 'super_admin' ? req.body.client_id : req.user.client_id

// POST /api/orders — registra una venta (POS)
router.post('/', requireFeature(F.POS), async (req, res) => {
  try {
    res.json(await service.createOrder(writeClient(req), req.body))
  } catch (e) { console.error('[orders/create]', e); fail(res, e) }
})

// GET /api/orders — historial de tickets (con líneas) para reimprimir
router.get('/', requireFeature(F.TICKETS, F.VENTAS, F.POS), async (req, res) => {
  const clientId = resolveClient(req)
  if (!clientId) return res.status(400).json({ error: 'client_id requerido' })
  try {
    res.json(await service.listHistory(clientId, req.query.from, req.query.to))
  } catch (e) { console.error('[orders/list]', e); fail(res, e) }
})

// GET /api/orders/sales — agregados para la vista en pantalla
router.get('/sales', requireFeature(F.VENTAS), async (req, res) => {
  try {
    res.json(await service.aggregate(resolveClient(req), req.query.from, req.query.to))
  } catch (e) { console.error('[ventas]', e); fail(res, e) }
})

// GET /api/orders/sales/export — Excel descargable
router.get('/sales/export', requireFeature(F.VENTAS), async (req, res) => {
  try {
    const { buffer, filename } = await report.buildSalesReport({
      clientId: resolveClient(req), from: req.query.from, to: req.query.to,
    })
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.send(buffer)
  } catch (e) { console.error('[ventas/export]', e); fail(res, e) }
})

// GET /api/orders/shift?date= — estado del turno + totales del día
router.get('/shift', requireFeature(F.CORTE, F.POS), async (req, res) => {
  const clientId = resolveClient(req)
  if (!clientId) return res.status(400).json({ error: 'client_id requerido' })
  try {
    res.json(await service.getShift(clientId, req.query.date))
  } catch (e) { console.error('[shift]', e); fail(res, e) }
})

// POST /api/orders/close — cierra el turno del día con conteo de efectivo
router.post('/close', requireFeature(F.CORTE), async (req, res) => {
  try {
    res.json(await service.closeShift(req.user, req.body, writeClient(req)))
  } catch (e) { console.error('[close]', e); fail(res, e) }
})

// GET /api/orders/closes — historial de cortes
router.get('/closes', requireFeature(F.CORTE), async (req, res) => {
  const clientId = resolveClient(req)
  if (!clientId) return res.status(400).json({ error: 'client_id requerido' })
  try {
    res.json(await service.listCloses(clientId))
  } catch (e) { fail(res, e) }
})

module.exports = router
