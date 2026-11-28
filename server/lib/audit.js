/**
 * audit.js — registro de la Bitácora (auditoría de acciones de administración).
 *
 * logAudit(req, { action, entity_type, entity_id, client_id, summary, actor })
 * Es "fire-and-forget": se llama SIN await y nunca lanza — si el registro falla,
 * solo hace console.error y la acción original sigue su curso.
 *
 * - action:      verbo del evento, ej. 'auth.login', 'user.create'.
 * - client_id:   empresa a la que pertenece el evento. NULL = evento global
 *                (solo lo ve super_admin). Define la visibilidad por empresa.
 * - actor:       override de { id, username, role } cuando req.user aún no existe
 *                (ej. en el login). Si se omite, se toma de req.user.
 */
const db = require('../db')
const { ipDe } = require('./ip')

async function logAudit(req, { action, entity_type = null, entity_id = null, client_id = null, summary = null, actor = null } = {}) {
  try {
    const a  = actor || req.user || {}
    const ip = ipDe(req)
    await db.runAsync(
      `INSERT INTO audit_log
         (actor_user_id, actor_username, actor_role, action, entity_type, entity_id, client_id, summary, ip)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [a.id ?? null, a.username ?? null, a.role ?? null, action,
       entity_type, entity_id ?? null, client_id ?? null, summary, ip]
    )
  } catch (e) {
    console.error('[audit] no se pudo registrar el evento:', e.message)
  }
}

module.exports = { logAudit }
