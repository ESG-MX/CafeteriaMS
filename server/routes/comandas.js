// ─────────────────────────────────────────────────────────────────────────
// ROUTE de comandas — capa HTTP delgada.
// Solo: lee req, llama al servicio, responde res. La lógica vive en
// services/comandas.service.js y el SQL en repositories/comandas.repo.js.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { broadcast } = require('../ws')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/comandas.service')
const report  = require('../services/comandaReport.service')
const { logAudit } = require('../lib/audit')

router.use(auth)

// Traduce un error del servicio a respuesta HTTP (usa e.status si viene tipado)
const fail = (res, e) => responderError(res, e)

/* ── Qué se audita en este módulo ───────────────────────────────────────────
   La CAPTURA de comandas NO se audita: la comanda ya es su propio registro
   (created_by, created_by_name, created_at) y son decenas al día — llenarían
   la bitácora y taparían las acciones de administración.
   Sí se auditan los dos cambios que se SOBRESCRIBEN sin dejar rastro:
     · las ventanas de servicio (MERGE que pisa el valor anterior), igual que
       su equivalente de comedor `schedules`;
     · el servicio de facturación de una comanda (UPDATE que pisa nombre y
       precio, y es lo que alimenta el reporte de Facturación).
   `mark-printed` se queda fuera: es ruido operativo.
────────────────────────────────────────────────────────────────────────────── */
const money = v => (v === null || v === undefined) ? '—' : `$${Number(v).toFixed(2)}`
// Un juego de cargos en una línea legible: "Dieta Especial ×2 ($100.00) · Postre ($35.00)"
const cargosLabel = (list) => {
  if (!list?.length) return 'sin servicio'
  return list
    .map(c => `${c.service_name}${c.qty > 1 ? ` ×${c.qty}` : ''} (${money(c.service_price)})`)
    .join(' · ')
}

// GET /api/comandas/windows — ventanas de servicio de la empresa.
// CONFIGURACION va explícito: la pantalla Configuración las lee para editarlas,
// y no debe depender de que el ADC además tenga 'cocina'.
router.get('/windows', requireFeature(F.COMANDAS, F.COCINA, F.CONFIGURACION), async (req, res) => {
  const client_id = scopeClient(req) || req.query.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    res.json(await service.getWindowsView(client_id))
  } catch (e) { fail(res, e) }
})

/* PUT /api/comandas/windows — configurar ventanas. Lo define el ADC (y el operador),
   NO el gestor del hospital: en Demo Company C el horario lo pone el operador. Por eso el
   guard es CONFIGURACION (la pantalla Configuración) y no COMANDAS.
   ⚠️ No confundir con los horarios de COMEDOR (`schedules`, /services), que sí
   define el cliente — son otra tabla y otra pantalla. */
router.put('/windows', requireFeature(F.CONFIGURACION), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const guardadas = await service.saveWindows(client_id, req.body.windows)
    if (guardadas.length) {
      const detalle = guardadas
        .map(w => `${w.meal} abre ${w.start_time}, cierra captura ${w.deadline_label} (${w.lead_minutes} min antes)`)
        .join(' · ')
      logAudit(req, {
        action: 'comanda.windows_update', entity_type: 'meal_window',
        client_id: Number(client_id) || null,
        summary: `Configuró ventanas de servicio → ${detalle}`,
      })
    }
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

// POST /api/comandas — registra una comanda.
// También la usa el ADC para los VALES (pantalla /vales): misma regla de
// negocio, distinto respaldo. El servicio decide qué puede saltarse cada uno.
router.post('/', requireFeature(F.COMANDAS, F.VALES), async (req, res) => {
  // La empresa sale del token (comandas/admin_empresa); super_admin la manda
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const comanda = await service.createComanda(req.user, { ...req.body, client_id })
    broadcast({ type: 'comanda', data: comanda })
    res.json(comanda)
  } catch (e) { fail(res, e) }
})

/* POST /api/comandas/colacion — una fila por (área, turno) con la CANTIDAD.
   Va antes de /:id/service para que no lo capture como un id.
   Guard `VALES` = solo el ADC, que es quien las captura. Se probó dejándolo
   también en Comandas y se retiró: dos pantallas para lo mismo solo multiplican
   dónde buscarlo. Si algún turno sin ADC lo necesita, es agregar COMANDAS aquí
   y el componente `CapturaColacion` en esa pantalla. */
router.post('/colacion', requireFeature(F.VALES), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const c = await service.createColacion(req.user, { ...req.body, client_id })
    broadcast({ type: 'comanda', data: c })
    res.json(c)
  } catch (e) { fail(res, e) }
})

/* POST /api/comandas/servicio-bulk — Hermanos, Hermano Félix, Residentes por
   cantidad. Mismo guard que las colaciones: lo captura el ADC. */
router.post('/servicio-bulk', requireFeature(F.VALES), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const c = await service.createServicioBulk(req.user, { ...req.body, client_id })
    broadcast({ type: 'comanda', data: c })
    res.json(c)
  } catch (e) { fail(res, e) }
})

/* POST /api/comandas/floor — captura POR PISO: un piso + N dietas con su
   comentario (formato simple). Cada línea es una comanda y se avisa UNA POR UNA
   con sus datos: Cocina solo agrega a su lista (y auto-imprime en térmico) las
   que llegan con `data`; un aviso sin datos, como el de /confirm, no la actualiza
   hasta el siguiente sondeo. Guard COMANDAS (el ADC no captura por piso: sus
   vales van por POST /). Va antes de /:id/service. */
router.post('/floor', requireFeature(F.COMANDAS), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await service.createFloorComandas(req.user, { ...req.body, client_id })
    r.comandas.forEach(c => broadcast({ type: 'comanda', data: c }))
    res.json(r)
  } catch (e) {
    // Un fallo a mitad del guardado: lo que sí se creó igual debe llegar a Cocina.
    if (Array.isArray(e.comandas)) e.comandas.forEach(c => broadcast({ type: 'comanda', data: c }))
    fail(res, e)
  }
})

// POST /api/comandas/confirm — confirma en lote las propuestas del censo.
// Va antes de /:id/service para que no lo capture como un id.
router.post('/confirm', requireFeature(F.COMANDAS), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await service.confirmComandas(req.user, client_id, req.body.rows)
    // Un solo broadcast para todo el lote: cocina no necesita 200 avisos
    if (r.created) broadcast({ type: 'comanda' }, client_id)    // sin cuerpo: la empresa va explícita
    res.json(r)
  } catch (e) { fail(res, e) }
})

/* GET /api/comandas — comandas de una fecha de servicio (default hoy).
   EXTRAORDINARIOS va en la lista: la vista de solo lectura del hospital sale de
   estos mismos datos, no de un endpoint propio — no hay nada nuevo que exponer. */
router.get('/', requireFeature(F.COMANDAS, F.COCINA, F.EXTRAORDINARIOS), async (req, res) => {
  const client_id = scopeClient(req) || req.query.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    // `sin_foraneos=1` lo manda solo Cocina: los vales de foráneos no se imprimen ahí.
    res.json(await service.listComandas(client_id, req.query.date, { sinForaneos: req.query.sin_foraneos === '1' }))
  } catch (e) { fail(res, e) }
})

// GET /api/comandas/history — comandas de un rango. Feature propio: Cocina
// (kiosco de contraseña compartida) NO lo alcanza.
router.get('/history', requireFeature(F.HISTORIAL_COMANDAS, F.EXTRAORDINARIOS), async (req, res) => {
  const client_id = scopeClient(req) || req.query.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    res.json(await service.listHistory(client_id, req.query))
  } catch (e) { fail(res, e) }
})

// POST /api/comandas/mark-printed — marca etiquetas como impresas
router.post('/mark-printed', requireFeature(F.COMANDAS, F.COCINA), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    res.json(await service.markPrinted(client_id, req.body.ids))
  } catch (e) { fail(res, e) }
})

/* PUT /api/comandas/:id/service — asigna el servicio de facturación.

   🚨 Guard REPORTES = solo el ADC (y el operador): quien emite la factura decide el
   cargo. Antes era (COMANDAS, COCINA), así que lo cambiaban también el
   capturista y el KIOSCO de cocina — contraseña compartida. Como esto es lo que
   alimenta el reporte de Facturación, la bitácora registraba un cargo objetable
   a nombre de una TERMINAL y no de una persona; el ADC ya es cuenta nominal, así
   que restringirlo vuelve el registro atribuible sin añadir ningún mecanismo.
   Cocina sigue VIENDO el cargo (va en el ticket), sin poder cambiarlo.
   ⚠️ En las horas sin ADC nadie reasigna: la comanda conserva su cargo
   automático o cae en "Sin servicio asignar", y el ADC lo corrige antes de
   emitir. Es corregible; perder la comanda no lo sería. */
router.put('/:id/service', requireFeature(F.REPORTES), async (req, res) => {
  const client_id = scopeClient(req) || req.body.client_id
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  try {
    const r = await service.setService(client_id, req.params.id, req.body)
    // Solo se registra si la comanda existía y si el juego de cargos cambió de
    // verdad: reasignar lo mismo no es un movimiento que auditar.
    const antes = cargosLabel(r.previous)
    const ahora = cargosLabel(r.charges)
    if (r.previous !== null && antes !== ahora) {
      logAudit(req, {
        action: 'comanda.service_set', entity_type: 'comanda',
        entity_id: Number(req.params.id) || null,
        client_id: Number(client_id) || null,
        summary: `Facturación de la comanda #${req.params.id}: ${antes} → ${ahora}`,
      })
    }
    res.json(r)
  } catch (e) { fail(res, e) }
})

// GET /api/comandas/report — Excel (totales por servicio + resumen por dieta)
router.get('/report', requireFeature(F.REPORTES), async (req, res) => {
  try {
    const { buffer, filename, folio, huella } = await report.buildReport({
      template: req.query.format,   // 'hospital' (cierre) | 'detallado' | (facturación a futuro)
      role: req.user.role, userClientId: req.user.client_id,
      clientIdParam: req.query.client_id, from: req.query.from, to: req.query.to,
      // Va al PIE del archivo: si el reporte acaba circulando fuera, dice de dónde salió.
      usuario: req.user.full_name || req.user.username,
    })
    /* Se audita la DESCARGA: el reporte lleva pacientes e importes fuera del
       sistema. Ver CLAUDE.md → Bitácora.
       🔑 Con FOLIO y HUELLA: ante un reporte objetado, se recalcula el SHA-256
       del archivo que presenten y se compara con el que quedó aquí. Si no
       coincide, ese archivo no es el que se emitió — aunque solo hayan
       borrado el pie. */
    logAudit(req, {
      action: 'report.download', entity_type: 'report',
      client_id: Number(req.query.client_id) || req.user.client_id || null,
      summary: `Descargó el reporte de comandas "${req.query.format || 'hospital'}"`
        + ` (${req.query.from || 'inicio'} → ${req.query.to || 'hoy'})`
        + ` · Folio ${folio} · SHA-256 ${huella}`,
    })
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`)
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    res.send(buffer)
  } catch (e) { console.error('[comandas/report]', e); fail(res, e) }
})

module.exports = router
