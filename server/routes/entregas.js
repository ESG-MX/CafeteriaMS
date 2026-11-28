// ─────────────────────────────────────────────────────────────────────────
// ROUTE de recepción de charolas (Frente 3) — capa HTTP delgada.
// Las reglas viven en services/entregas.service.js.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const { logAudit } = require('../lib/audit')
const service = require('../services/entregas.service')

const fail = (res, e) => responderError(res, e)

router.use(auth, requireFeature(F.RECEPCION))

const empresaDe = (req, src) => scopeClient(req) || src.client_id

// Las tres cifras del área+turno, para mostrarlas ANTES de pedir la firma.
router.get('/resumen', async (req, res) => {
  const client_id = empresaDe(req, req.query)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try { res.json(await service.resumen(client_id, req.query)) } catch (e) { fail(res, e) }
})

router.get('/', async (req, res) => {
  const client_id = empresaDe(req, req.query)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try { res.json(await service.listar(client_id, req.query.date)) } catch (e) { fail(res, e) }
})

// GET /historial — rango de fechas + resumen. Va ANTES de /:id/firma.
router.get('/historial', async (req, res) => {
  const client_id = empresaDe(req, req.query)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try { res.json(await service.historial(client_id, req.query)) } catch (e) { fail(res, e) }
})

/* GET /:id/firma — la imagen de la firma. Va aparte del listado a propósito:
   son imágenes y traerlas en cada consulta del día cargaría cientos de KB que
   casi nunca se miran. Es lo que se enseña cuando una entrega se objeta. */
router.get('/:id/firma', async (req, res) => {
  const client_id = empresaDe(req, req.query)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await service.firma(client_id, req.params.id)
    res.json(r)
  } catch (e) { fail(res, e) }
})

router.post('/', async (req, res) => {
  const client_id = empresaDe(req, req.body)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const e = await service.registrar(req.user, client_id, req.body)
    /* Se audita: es el comprobante de que una entrega ocurrió y de quién la
       recibió. El resumen lleva las tres cifras porque una diferencia es
       justo lo que alguien va a querer reconstruir después. */
    logAudit(req, {
      action: 'tray.receipt', entity_type: 'tray_receipt', entity_id: e.id,
      client_id: Number(client_id) || null,
      summary: `${e.department} · ${e.meal}: ${e.received} de ${e.sent} charolas`
        + ` (censo ${e.patients}) — recibió ${e.received_by}`
        + (e.reason ? ` · ${e.reason}` : '')
        + (e.notes ? ` · Obs: ${e.notes}` : '')
        + (e.desfasada ? ' · ⚠ subida mucho después de firmarse' : ''),
    })
    res.json(e)
  } catch (e) { fail(res, e) }
})

module.exports = router
