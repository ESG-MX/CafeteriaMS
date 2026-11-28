const express = require('express');
const router  = express.Router();
const { responderError } = require('../lib/errorSeguro');
const db      = require('../db');
const { auth, adminOnly, scopeClient } = require('../middleware/auth');
const { logAudit } = require('../lib/audit');
const service = require('../services/clients.service');
const { importWarehouses } = require('../lib/importWarehouses');
const { tieneEmpresasAsignadas } = require('../lib/permissions');
const usersRepo = require('../repositories/users.repo');

const fail = (res, e) => responderError(res, e)
const idDe = (req) => Number(req.params.id)

// Público — lo pide el selector del login, sin token. Solo activas.
// Los datos completos (configuración por unidad) requieren token en GET /:id
router.get('/', async (req, res) => {
  try { res.json(await service.list()) } catch (e) { fail(res, e) }
});

// Las empresas ASIGNADAS a quien las opera de a una (super_consulta): lo que
// ofrece el cambiador de la barra superior. Va antes de /:id.
router.get('/mine', auth, async (req, res) => {
  if (!tieneEmpresasAsignadas(req.user.role))
    return res.status(403).json({ error: 'Tu perfil no tiene empresas asignadas' })
  try { res.json(await usersRepo.empresasAsignadas(req.user.id)) } catch (e) { fail(res, e) }
});

/* Lo que alimenta la pantalla de Clientes de una cuenta de empresas asignadas:
   las mismas columnas que /all pero SOLO las suyas. Va aparte de /all a
   propósito: /all sigue reservada a super_admin con `adminOnly`, y así no hay
   una sola ruta con dos reglas. Se filtra aquí, en el servidor: esconder filas
   en la pantalla no impide pedirlas. */
router.get('/mine/all', auth, async (req, res) => {
  if (!tieneEmpresasAsignadas(req.user.role))
    return res.status(403).json({ error: 'Tu perfil no tiene empresas asignadas' })
  try {
    const mias = new Set((await usersRepo.asignacionesDe())
      .filter(a => a.user_id === req.user.id).map(a => a.client_id))
    res.json((await service.listAll()).filter(c => mias.has(c.id)))
  } catch (e) { fail(res, e) }
});

// Admin — TODAS las empresas (activas e inactivas) para gestionarlas
router.get('/all', auth, adminOnly, async (req, res) => {
  try { res.json(await service.listAll()) } catch (e) { fail(res, e) }
});

router.get('/:id', auth, async (req, res) => {
  // admin_empresa solo puede ver su propia empresa. Una cuenta de empresas
  // asignadas ve cualquiera de las suyas (no solo la que tiene en el token):
  // la pantalla de Clientes las lista todas y abre el detalle de cada una.
  try {
    if (tieneEmpresasAsignadas(req.user.role)) {
      if (!await usersRepo.estaAsignada(req.user.id, idDe(req)))
        return res.status(403).json({ error: 'Sin acceso a esta empresa' })
      return res.json(await service.detail(idDe(req), null))
    }
    res.json(await service.detail(idDe(req), scopeClient(req)))
  } catch (e) { fail(res, e) }
});

router.post('/', auth, adminOnly, async (req, res) => {
  try {
    const c = await service.create(req.body)
    logAudit(req, { action: 'client.create', entity_type: 'client', entity_id: c.id, client_id: c.id, summary: `Creó la empresa "${c.name}"` });
    res.json(c)
  } catch (e) { fail(res, e) }
});

// Carga los almacenes del catálogo (whs_clients.json) a la tabla clients.
// Casa por 'code' (no duplica). Acción deliberada de super_admin.
router.post('/import-warehouses', auth, adminOnly, async (req, res) => {
  try { res.json(await importWarehouses(db)) } catch (e) { fail(res, e) }
});

router.put('/:id', auth, adminOnly, async (req, res) => {
  try {
    const { name } = await service.update(idDe(req), req.body)
    logAudit(req, { action: 'client.update', entity_type: 'client', entity_id: idDe(req), client_id: idDe(req), summary: `Editó la empresa "${name}"` });
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
});

// Borrado SUAVE — desactiva (active=0). Reversible, conserva la fila.
router.delete('/:id', auth, adminOnly, async (req, res) => {
  try {
    const name = await service.deactivate(idDe(req))
    logAudit(req, { action: 'client.deactivate', entity_type: 'client', entity_id: idDe(req), client_id: idDe(req), summary: `Desactivó la empresa "${name}"` });
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
});

router.put('/:id/reactivate', auth, adminOnly, async (req, res) => {
  try {
    const name = await service.reactivate(idDe(req))
    logAudit(req, { action: 'client.activate', entity_type: 'client', entity_id: idDe(req), client_id: idDe(req), summary: `Reactivó la empresa "${name}"` });
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
});

// Borrado DEFINITIVO — solo si la empresa está vacía. Irreversible.
router.delete('/:id/permanent', auth, adminOnly, async (req, res) => {
  try {
    const name = await service.removePermanently(idDe(req))
    logAudit(req, { action: 'client.delete', entity_type: 'client', entity_id: idDe(req), client_id: idDe(req), summary: `Eliminó definitivamente la empresa "${name}"` });
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
});

router.post('/:id/services', auth, adminOnly, async (req, res) => {
  try { res.json(await service.setService(idDe(req), req.body)) }
  catch (e) { responderError(res, e, 400) }
});

router.delete('/:id/services/:sid', auth, adminOnly, async (req, res) => {
  try {
    await service.removeService(idDe(req), req.params.sid)
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
});

// ── Configuración de operación (horarios, impresión, facturación…) ────────
// Quién puede tocar cada ajuste lo decide AJUSTES en el servicio.
router.put('/:id/settings', auth, async (req, res) => {
  try { res.json(await service.saveSettings(req.user, idDe(req), req.body)) }
  catch (e) { fail(res, e) }
})

// ── Métodos de cobro ──────────────────────────────────────────────────────
/* 🔒 Mismo alcance que GET /:id: super_admin ve cualquiera; una cuenta de empresas
   asignadas, las suyas; las demás, solo la de su token. Antes bastaba con tener
   sesión para leer los métodos de cobro de cualquier empresa. */
router.get('/:id/scan-methods', auth, async (req, res) => {
  try {
    if (req.user.role !== 'super_admin') {
      if (tieneEmpresasAsignadas(req.user.role)) {
        if (!await usersRepo.estaAsignada(req.user.id, idDe(req)))
          return res.status(403).json({ error: 'Sin acceso a esta empresa' })
      } else if (Number(scopeClient(req)) !== idDe(req)) {
        return res.status(403).json({ error: 'Sin acceso a esta empresa' })
      }
    }
    res.json(await service.scanMethods(idDe(req)))
  } catch (e) { fail(res, e) }
})

router.put('/:id/scan-methods/:method', auth, adminOnly, async (req, res) => {
  const { enabled } = req.body
  try {
    await service.setScanMethod(idDe(req), req.params.method, enabled)
    logAudit(req, { action: 'scanmethod.update', entity_type: 'client', entity_id: idDe(req), client_id: idDe(req), summary: `Método de cobro "${req.params.method}" ${enabled ? 'activado' : 'desactivado'}` })
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

module.exports = router;
