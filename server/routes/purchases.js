// ─────────────────────────────────────────────────────────────────────────
// ROUTE de compras (comedor) — capa HTTP delgada.
// Historial, Consumo y los dos reportes Excel. Las reglas y el armado de los
// documentos viven en services/purchases.service.js; el SQL en
// repositories/purchases.repo.js.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { auth } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/purchases.service')
const asistencia = require('../services/asistencia.service')
const { logAudit } = require('../lib/audit')

router.use(auth)

// Las descargas se auditan: sacan del sistema la plantilla cobrada y sus
// importes. Ver CLAUDE.md → Bitácora.
const auditarDescarga = (req, nombre, from, to) => logAudit(req, {
  action: 'report.download', entity_type: 'report',
  client_id: Number(scope(req)) || null,
  summary: `Descargó el reporte ${nombre} (${from || 'inicio'} → ${to || 'hoy'})`,
})

const fail = (res, e) => {
  console.error('[purchases]', e)
  responderError(res, e)
}

const sendXlsx = (res, { buffer, filename }) => {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.send(buffer)
}

// El alcance por empresa lo resuelve el servicio a partir del token
const scope = (req) => service.scopeOf(req.user, req.query.client_id)

// ── Historial ────────────────────────────────────────────────────────────
router.get('/', requireFeature(F.HISTORIAL), async (req, res) => {
  const { from, to, service_type_id, employee_id } = req.query
  try {
    res.json(await service.listHistory({
      clientId: scope(req), from, to, service_type_id, employee_id,
    }))
  } catch (e) { fail(res, e) }
})

// ── Reporte Desglosado ───────────────────────────────────────────────────
router.get('/report/detail', requireFeature(F.REPORTES), async (req, res) => {
  const { from, to } = req.query
  try {
    auditarDescarga(req, 'Desglosado', from, to)
    sendXlsx(res, await service.buildDetailReport({ clientId: scope(req), from, to }))
  } catch (e) { fail(res, e) }
})

// ── Reporte Cierre de Mes ────────────────────────────────────────────────
router.get('/report/payroll', requireFeature(F.REPORTES), async (req, res) => {
  const { from, to } = req.query
  try {
    auditarDescarga(req, 'Cierre de Mes', from, to)
    sendXlsx(res, await service.buildPayrollReport({ clientId: scope(req), from, to }))
  } catch (e) { fail(res, e) }
})

// ── Reporte de Asistencia (lista de comensales: empleado × día) ──────────
/* Se audita DESPUÉS de armarlo, con folio y huella: el archivo lleva el padrón
   completo de la unidad, y la huella permite demostrar si fue alterado. Es de
   UNA unidad (el servicio rechaza «todos»). */
router.get('/report/asistencia', requireFeature(F.REPORTES), async (req, res) => {
  const { from, to } = req.query
  try {
    const clientId = scope(req)
    const r = await asistencia.buildAsistenciaReport({
      clientId, from, to, usuario: req.user.full_name || req.user.username,
    })
    logAudit(req, {
      action: 'report.download', entity_type: 'report', client_id: Number(clientId) || null,
      summary: `Descargó el reporte de Asistencia (${from || 'inicio'} → ${to || 'hoy'})`
        + ` · ${r.resumen.empleados} empleados (${r.resumen.conConsumo} con consumo / ${r.resumen.sinConsumo} sin)`
        + ` · ${r.resumen.dias} días · ${r.resumen.cobros} cobros`
        + ` · Folio ${r.folio} · SHA-256 ${r.huella}`,
    })
    sendXlsx(res, r)
  } catch (e) { fail(res, e) }
})

// ── Consumo ──────────────────────────────────────────────────────────────
// Solo lectura, informativo para el cliente. NO genera documento descargable:
// el reporte oficial de cobro lo controla el operador (report/detail, report/payroll).
router.get('/consumo', requireFeature(F.CONSUMO), async (req, res) => {
  const { from, to } = req.query
  try {
    res.json(await service.consumo({ clientId: scope(req), from, to }))
  } catch (e) { fail(res, e) }
})

/* Detalle por colaborador. El alcance de empresa es el mismo del resto; la
   bandera por unidad la revisa el servicio. */
router.get('/consumo/detalle', requireFeature(F.CONSUMO), async (req, res) => {
  /* ⚠️ `servicio`, no `service`: ese nombre es el módulo importado arriba y
     destructurarlo del query lo TAPA dentro del handler. */
  const { from, to, servicio, q, page } = { ...req.query, servicio: req.query.service }
  try {
    res.json(await service.consumoDetalle(req.user, {
      clientId: scope(req), from, to, service: servicio, q: (q || '').trim() || null, page,
    }))
  } catch (e) { fail(res, e) }
})

module.exports = router
