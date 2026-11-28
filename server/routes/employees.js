// ─────────────────────────────────────────────────────────────────────────
// ROUTE de empleados — capa HTTP delgada. Lógica en services/employees.service,
// SQL en repositories/employees.repo. multer (subida de archivos) vive aquí
// porque es una preocupación de transporte HTTP.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const multer  = require('multer')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/employees.service')
const { logAudit } = require('../lib/audit')
const { soloXlsx } = require('../lib/archivosExcel')

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB máximo
  fileFilter: soloXlsx    // solo .xlsx: ver lib/archivosExcel.js
})

router.use(auth)

const fail = (res, e) => responderError(res, e, 500, e.extra)
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const sendXlsx = (res, { buffer, filename }) => {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('Content-Type', XLSX_MIME)
  res.send(buffer)
}

// ⚠️ Plantillas biométricas — va ANTES del guard general (y antes de /:id).
// La consume el Scanner de COBRO para identificar 1:N, no la pantalla de
// Empleados: el rol `scanner` no tiene el feature `empleados` y quedaría
// fuera. Devuelve solo id + plantilla, no el expediente del empleado.
// 🔒 SOLO el feature del cobro (SCANNER): antes también lo tenía EMPLEADOS, o sea el
// admin de la empresa podía bajar las huellas de toda su plantilla, y esa pantalla no
// las usa (solo escribe/borra la de un empleado, y ve `has_biometric`).
router.get('/biometric-templates', requireFeature(F.SCANNER), async (req, res) => {
  try {
    res.json(await service.biometricTemplates(scopeClient(req) || req.query.client_id))
  } catch (e) { fail(res, e) }
})

// De aquí en adelante todo pertenece a la pantalla de Empleados.
router.use(requireFeature(F.EMPLEADOS))

// Descargar plantilla Excel para carga masiva
router.get('/template', async (req, res) => {
  try { sendXlsx(res, await service.templateBuffer({ conIdLector: service.puedeIdLector(req.user.role) })) } catch (e) { fail(res, e) }
})

// Empleados + acceso a servicios en una sola consulta (evita N+1)
router.get('/with-services', async (req, res) => {
  try {
    res.json(await service.listWithServices(scopeClient(req) || req.query.client_id))
  } catch (e) { fail(res, e) }
})

router.get('/', async (req, res) => {
  try {
    res.json(await service.list(scopeClient(req)))
  } catch (e) { fail(res, e) }
})

// Descargar plantilla de servicios con empleados y estado actual
router.get('/services-template', async (req, res) => {
  try {
    sendXlsx(res, await service.servicesTemplateBuffer(scopeClient(req) || req.query.client_id))
  } catch (e) { fail(res, e) }
})

router.get('/:id', async (req, res) => {
  try {
    res.json(await service.getOne(req.params.id, scopeClient(req)))
  } catch (e) { fail(res, e) }
})

router.post('/', async (req, res) => {
  try {
    const clientId = scopeClient(req) || req.body.client_id
    const result = await service.create({ clientId, body: req.body, role: req.user.role })
    logAudit(req, {
      action: 'employee.create', entity_type: 'employee', entity_id: result?.id ?? null,
      client_id: clientId || null,
      summary: `Dio de alta al empleado "${req.body.name || req.body.employee_number}" (No. ${req.body.employee_number})`,
    })
    res.json(result)
  } catch (e) { fail(res, e) }
})

router.put('/:id', async (req, res) => {
  try {
    const clientId = scopeClient(req) || req.body.client_id
    // Estado previo: permite distinguir una baja/reactivación de una edición
    // normal. Si falla la lectura, se degrada a 'editó' sin romper el update.
    const before = await service.getOne(req.params.id, scopeClient(req)).catch(() => null)
    const result = await service.update({ id: req.params.id, clientId, body: req.body, role: req.user.role, scope: scopeClient(req) })

    const nowActive = req.body.active
    const act  = (nowActive == 0 && before?.active != 0) ? 'employee.deactivate'
               : (nowActive == 1 && before?.active == 0) ? 'employee.activate'
               : 'employee.update'
    const verb = act === 'employee.deactivate' ? 'Dio de baja'
               : act === 'employee.activate'   ? 'Reactivó'
               : 'Editó'
    logAudit(req, {
      action: act, entity_type: 'employee', entity_id: Number(req.params.id),
      client_id: (clientId || before?.client_id) || null,
      summary: `${verb} al empleado "${req.body.name || before?.name || `#${req.params.id}`}"` +
        // El id del lector es la llave del cobro por terminal: si cambia, que quede dicho.
        (result.id_lector
          ? ` · ID de lector: ${result.id_lector.antes ?? '(vacío)'} → ${result.id_lector.despues ?? '(vacío)'}`
          : ''),
    })
    res.json(result)
  } catch (e) { fail(res, e) }
})

// Guardar plantilla biométrica (admin)
router.put('/:id/biometric', async (req, res) => {
  try {
    res.json(await service.setBiometric({ id: req.params.id, scope: scopeClient(req), template: req.body.biometric_template }))
  } catch (e) { fail(res, e) }
})

// Borrar plantilla biométrica
router.delete('/:id/biometric', async (req, res) => {
  try {
    res.json(await service.clearBiometric({ id: req.params.id, scope: scopeClient(req) }))
  } catch (e) { fail(res, e) }
})

// Acceso individual a servicios
router.put('/:id/services', async (req, res) => {
  try {
    res.json(await service.saveServices(req.params.id, req.body, scopeClient(req)))
  } catch (e) { fail(res, e) }
})

// Carga masiva de acceso a servicios (JSON)
router.post('/services/bulk', async (req, res) => {
  try {
    res.json(await service.bulkServices(req.body, scopeClient(req)))
  } catch (e) { fail(res, e) }
})

// Subir Excel de servicios
router.post('/services-bulk-upload', upload.single('file'), async (req, res) => {
  try {
    res.json(await service.servicesBulkUpload({
      clientId: scopeClient(req) || req.body.client_id, fileBuffer: req.file?.buffer,
    }))
  } catch (e) { fail(res, e) }
})

// Subir Excel de empleados (alta/actualización masiva)
router.post('/bulk-upload', upload.single('file'), async (req, res) => {
  try {
    const clientId = scopeClient(req) || req.body.client_id
    const r = await service.bulkUpload({ clientId, fileBuffer: req.file?.buffer, mode: req.body.mode, role: req.user.role })
    const errs = r?.errors?.length ? `, ${r.errors.length} con error` : ''
    const ids = r?.ids ? `, ${r.ids} ID biométrico(s) escritos` : ''
    logAudit(req, {
      action: 'employee.bulk_upload', entity_type: 'employee', client_id: clientId || null,
      summary: `Carga masiva de empleados (${r?.mode || 'agregar'}): ${r?.created ?? 0} creados, ${r?.updated ?? 0} actualizados, ${r?.deactivated ?? 0} dados de baja${ids}${errs}`,
    })
    res.json(r)
  } catch (e) { fail(res, e) }
})

module.exports = router
