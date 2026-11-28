// ─────────────────────────────────────────────────────────────────────────
// ROUTE del censo de pacientes — capa HTTP delgada.
// Solo: lee req, llama al servicio, responde res. La lógica vive en
// services/patients.service.js y el SQL en repositories/patients.repo.js.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const multer  = require('multer')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/patients.service')
const { logAudit } = require('../lib/audit')
const { soloXlsx } = require('../lib/archivosExcel')

// multer vive en el route porque subir un archivo es transporte HTTP, no negocio
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },   // 10 MB
  fileFilter: soloXlsx,                     // solo .xlsx: ver lib/archivosExcel.js
})

router.use(auth)

const fail = (res, e) => responderError(res, e)

const sendXlsx = (res, buffer, filename) => {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.send(buffer)
}

// La empresa sale del token; super_admin la manda por query/body
const clientOf = (req) => scopeClient(req) || req.query.client_id || req.body.client_id

/* El alta/baja de un paciente SÍ va a bitácora (mismo criterio que `employees`):
   una baja deja de facturar sin más rastro que el UPDATE. La captura/revisión de
   comandas no: ya es su propio registro y son decenas al día.

   ⚠️ Las DOS siguientes van antes del guard de censo, con permiso ampliado: el
   ADC no lleva el padrón, pero un vale nace de un alta de urgencia y necesita
   buscar y dar de alta. Nada más — ni baja, ni edición, ni carga masiva.
   Mismo patrón que /employees/biometric-templates. */

// GET /api/patients — padrón de la unidad (?all=1 incluye bajas, ?search=)
router.get('/', requireFeature(F.CENSO, F.VALES), async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    res.json(await service.listPatients(client_id, {
      all: req.query.all === '1', search: (req.query.search || '').trim(),
    }))
  } catch (e) { fail(res, e) }
})

// POST /api/patients — alta (reactiva si es reingreso)
router.post('/', requireFeature(F.CENSO, F.VALES), async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const p = await service.createPatient(req.user, client_id, req.body)
    logAudit(req, {
      action: p.readmitted ? 'patient.readmit' : 'patient.create',
      entity_type: 'patient', entity_id: p.id, client_id: Number(client_id) || null,
      summary: p.readmitted
        ? `Reingreso de "${p.name}" (${p.department})`
        : `Alta de paciente "${p.name}" (${p.department})`,
    })
    res.json(p)
  } catch (e) { fail(res, e) }
})

// De aquí en adelante, solo quien lleva el censo.
router.use(requireFeature(F.CENSO))

// GET /api/patients/template — plantilla Excel para la carga masiva.
// Va ANTES de cualquier /:id para que no la capture como un id.
router.get('/template', async (req, res) => {
  try { sendXlsx(res, await service.templateBuffer(), 'plantilla-censo.xlsx') }
  catch (e) { fail(res, e) }
})

// GET /api/patients/export — censo actual CON ID, para editarlo y resubirlo
// GET /export — censo con ID, para editar y resubir. Se AUDITA: es el único
// punto por el que el padrón sale completo. Ver CLAUDE.md → Bitácora.
router.get('/export', async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const { buffer, total } = await service.exportBuffer(client_id, { generadoPor: req.user.username })
    logAudit(req, {
      action: 'patient.export', entity_type: 'patient',
      client_id: Number(client_id) || null,
      summary: `Descargó el censo (${total} paciente${total === 1 ? '' : 's'})`,
    })
    sendXlsx(res, buffer, 'censo-actual.xlsx')
  } catch (e) { fail(res, e) }
})

// POST /api/patients/bulk-upload — alta masiva desde Excel
router.post('/bulk-upload', upload.single('file'), async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await service.bulkUpload({ user: req.user, clientId: client_id, fileBuffer: req.file?.buffer })
    const errs = r.errors.length ? `, ${r.errors.length} con error` : ''
    logAudit(req, {
      action: 'patient.bulk_upload', entity_type: 'patient',
      client_id: Number(client_id) || null,
      summary: `Carga masiva de censo: ${r.created} altas, ${r.readmitted} reingresos, ${r.updated} actualizados${errs}`,
    })
    res.json(r)
  } catch (e) { fail(res, e) }
})

// GET /api/patients/proposals?date=YYYY-MM-DD — propuestas de comanda del día
router.get('/proposals', async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    // `meal` decide si un paciente que se da de baja ese día alcanza el servicio
    res.json(await service.proposalsFor(client_id, req.query.date, req.query.meal))
  } catch (e) { fail(res, e) }
})

// POST /api/patients/:id/readmit — reingreso (reactiva la misma fila)
router.post('/:id/readmit', async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const p = await service.readmitPatient(client_id, req.params.id, req.body)
    logAudit(req, {
      action: 'patient.readmit', entity_type: 'patient', entity_id: p.id,
      client_id: Number(client_id) || null,
      summary: `Reingreso de "${p.name}" (${p.department})`,
    })
    res.json(p)
  } catch (e) { fail(res, e) }
})

// PUT /api/patients/:id — edición
router.put('/:id', async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const p = await service.updatePatient(client_id, req.params.id, req.body)
    logAudit(req, {
      action: 'patient.update', entity_type: 'patient', entity_id: Number(req.params.id) || null,
      client_id: Number(client_id) || null,
      summary: `Editó al paciente "${p.name}"`
             + (p.discharge_date ? ` · baja programada ${String(p.discharge_date).slice(0, 10)}` : ''),
    })
    res.json(p)
  } catch (e) { fail(res, e) }
})

// DELETE /api/patients/:id — baja (egreso). Conserva la fila.
router.delete('/:id', async (req, res) => {
  const client_id = clientOf(req)
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const p = await service.dischargePatient(client_id, req.params.id, req.body?.date)
    logAudit(req, {
      action: 'patient.discharge', entity_type: 'patient', entity_id: Number(req.params.id) || null,
      client_id: Number(client_id) || null,
      summary: `Baja del paciente "${p.name}"`,
    })
    res.json(p)
  } catch (e) { fail(res, e) }
})

module.exports = router
