// ─────────────────────────────────────────────────────────────────────────
// ROUTE de vales — capa HTTP delgada. La lógica vive en services/vales.service.js
// y el SQL en repositories/vales.repo.js. Ver docs/BACKLOG.md → U20.
//
// Guard VALES (el ADC y Super Admin), como el resto de los vales. Cada comanda que
// genera un vale se avisa a Cocina UNA POR UNA con sus datos (igual que el registro
// por piso): Cocina solo agrega a su lista las que llegan con `data`.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { broadcast } = require('../ws')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/vales.service')

router.use(auth)

const fail = (res, e) => responderError(res, e)
const empresa = (req) => scopeClient(req) || req.body?.client_id || req.query?.client_id

// Registra un vale. Un fallo a mitad del guardado: lo que sí se creó igual llega a Cocina.
const registrar = (crear) => async (req, res) => {
  const client_id = empresa(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await crear(req.user, { ...req.body, client_id })
    r.comandas.forEach(c => broadcast({ type: 'comanda', data: c }))
    res.json(r)
  } catch (e) {
    if (Array.isArray(e.comandas)) e.comandas.forEach(c => broadcast({ type: 'comanda', data: c }))
    fail(res, e)
  }
}

// POST /api/vales/pacientes — pestaña 1: líneas de (comida, piso, dieta, comentario).
router.post('/pacientes', requireFeature(F.VALES), registrar(service.createValePacientes))

// POST /api/vales/foraneos — pestaña 2: cuántos desayunos, comidas y cenas.
router.post('/foraneos', requireFeature(F.VALES), registrar(service.createValeForaneos))

// GET /api/vales?date=AAAA-MM-DD&kind=paciente|foraneo — los vales del día, SIN la firma
// (pesa cientos de KB y casi nunca se mira).
router.get('/', requireFeature(F.VALES), async (req, res) => {
  const client_id = empresa(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try { res.json(await service.listarDelDia(client_id, req.query.date, req.query.kind)) }
  catch (e) { fail(res, e) }
})

// GET /api/vales/:id/firma — la firma de un vale, aparte.
router.get('/:id/firma', requireFeature(F.VALES), async (req, res) => {
  const client_id = empresa(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try { res.json(await service.obtenerFirma(client_id, req.params.id)) }
  catch (e) { fail(res, e) }
})

module.exports = router
