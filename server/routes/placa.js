// ─────────────────────────────────────────────────────────────────────────
// ROUTE de la placa mensual — capa HTTP delgada. Las reglas viven en services/placa.service.js.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/placa.service')
const { logAudit } = require('../lib/audit')

router.use(auth)

const enviar = (res, buffer, filename) => {
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  res.send(buffer)
}

/* Mismo guard que el resto de los reportes: lo bajan el ADC y el operador. Los dos reportes de la placa
   comparten ruta, permiso y bitácora: sale del sistema un entregable con cifras que se facturan. */
const descarga = (nombre, construir) => async (req, res) => {
  const client_id = scopeClient(req) || req.query.client_id
  try {
    const r = await construir({ clientId: client_id, mes: req.query.mes, fecha: req.query.fecha })
    logAudit(req, {
      action: 'report.download', entity_type: 'report', client_id: Number(client_id) || null,
      summary: `Descargó ${nombre} de ${r.unidad} (${req.query.mes || req.query.fecha}) · ${r.total} dietas`,
    })
    enviar(res, r.buffer, r.filename)
  } catch (e) {
    console.error('[placa]', e)
    responderError(res, e)
  }
}

router.get('/mensual', requireFeature(F.REPORTES), descarga('la placa mensual', service.buildPlacaMensual))
router.get('/detallado', requireFeature(F.REPORTES), descarga('el reporte detallado de la placa', service.buildPlacaDetallado))

module.exports = router
