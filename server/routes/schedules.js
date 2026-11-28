const express = require('express');
const router = express.Router();
const { responderError } = require('../lib/errorSeguro');
const { auth } = require('../middleware/auth');
const { F, requireFeature } = require('../lib/permissions');
const { logAudit } = require('../lib/audit');
const service = require('../services/schedules.service');

const fail = (res, e) => responderError(res, e);

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

// Toda ruta de horarios requiere sesión
router.use(auth);
// Los horarios de cobro se configuran desde la pantalla de Servicios.
router.use(requireFeature(F.SERVICIOS));

// Editar horarios lo pueden hacer super_admin y admin_empresa (Gestor).
// scanner y adc no gestionan horarios.
function canEditSchedules(req, res, next) {
  if (req.user?.role === 'super_admin' || req.user?.role === 'admin_empresa') return next();
  return res.status(403).json({ error: 'Sin permiso para modificar horarios' });
}

/* 🔒 Qué horarios ve y toca cada quien lo decide services/schedules.service.js:
   super_admin todos; los demás solo los de servicios que su empresa tiene. */
router.get('/', async (req, res) => {
  try {
    const rows = await service.list(req.user);
    res.json(rows.map(r => ({ ...r, day_name: DAYS[r.day_of_week] })));
  } catch (e) { fail(res, e); }
});

router.post('/', canEditSchedules, async (req, res) => {
  try {
    const { id, horario: h } = await service.create(req.user, req.body);
    logAudit(req, { action: 'schedule.create', entity_type: 'schedule', entity_id: id, client_id: req.user.client_id || null, summary: `Creó horario de ${DAYS[h.day_of_week] || h.day_of_week} (${h.start_time}–${h.end_time})` });
    res.json({ id });
  } catch (e) { fail(res, e); }
});

/* ⚠️ Antes este PUT no validaba NADA, ni siquiera los campos requeridos que sí
   pedía el POST: por aquí entró el "14:00–04:00" que dejó a Comida Sores sin
   cubrir ninguna hora tres días de la semana. */
router.put('/:id', canEditSchedules, async (req, res) => {
  try {
    const { horario: h } = await service.update(req.user, req.params.id, req.body);
    logAudit(req, { action: 'schedule.update', entity_type: 'schedule', entity_id: Number(req.params.id), client_id: req.user.client_id || null, summary: `Editó horario de ${DAYS[h.day_of_week] || h.day_of_week} (${h.start_time}–${h.end_time})` });
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

router.delete('/:id', canEditSchedules, async (req, res) => {
  try {
    await service.remove(req.user, req.params.id);
    logAudit(req, { action: 'schedule.delete', entity_type: 'schedule', entity_id: Number(req.params.id), client_id: req.user.client_id || null, summary: 'Eliminó un horario' });
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

module.exports = router;
