const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const db      = require('../db')
const { auth } = require('../middleware/auth')
const { tieneEmpresasAsignadas } = require('../lib/permissions')

router.use(auth)

const PAGE_SIZE = 30

const { diaLocal, joinCliente } = require('../lib/sqlDates')

const JOIN_CLI    = joinCliente('a')
const FECHA_LOCAL = diaLocal('a.created_at')

// GET /api/audit — Bitácora. super_admin ve todo (y puede filtrar por empresa);
// admin_empresa ve SOLO los eventos de su propia empresa. Otros roles: 403.
router.get('/', async (req, res) => {
  const { role, client_id } = req.user
  /* super_consulta ve lo mismo que un admin_empresa: SOLO la empresa de su
     sesión, sin las acciones de super_admin. Cambiar de empresa cambia lo que ve. */
  const acotada = role === 'admin_empresa' || tieneEmpresasAsignadas(role)
  if (role !== 'super_admin' && !acotada)
    return res.status(403).json({ error: 'Sin acceso a la bitácora' })

  const { from, to, action, actor } = req.query
  const where  = []
  const params = []

  // Visibilidad por empresa. El admin_empresa ve SOLO su empresa y NUNCA las
  // acciones hechas por super_admin: esas son privadas del super usuario aunque
  // toquen su empresa. Se filtra aquí (servidor/BD), no en la UI.
  if (acotada) {
    where.push('a.client_id = ?'); params.push(client_id)
    where.push("(a.actor_role IS NULL OR a.actor_role <> 'super_admin')")
  } else if (req.query.client_id) {
    where.push('a.client_id = ?'); params.push(Number(req.query.client_id))
  }

  // Fecha en la zona de la unidad (created_at está en UTC). Las acciones sin
  // empresa (super_admin) caen en el default -6. Ver CLAUDE.md → Zona horaria.
  if (from)   { where.push(`${FECHA_LOCAL} >= ?`); params.push(from) }
  if (to)     { where.push(`${FECHA_LOCAL} <= ?`); params.push(to) }
  if (action) { where.push('a.action = ?');                    params.push(action) }
  if (actor)  { where.push('a.actor_username LIKE ?');         params.push('%' + actor + '%') }

  const wsql   = where.length ? 'WHERE ' + where.join(' AND ') : ''
  const p      = Math.max(1, Number(req.query.page) || 1)
  const offset = (p - 1) * PAGE_SIZE

  try {
    // El JOIN va también aquí: el filtro de fecha usa c.timezone_offset
    const totalRow = await db.getAsync(
      `SELECT COUNT(*) AS n FROM audit_log a ${JOIN_CLI} ${wsql}`, params)
    const total = totalRow?.n || 0
    const rows = await db.allAsync(
      `SELECT a.*, c.name AS client_name
         FROM audit_log a ${JOIN_CLI}
         ${wsql}
        ORDER BY a.created_at DESC
        OFFSET ${offset} ROWS FETCH NEXT ${PAGE_SIZE} ROWS ONLY`,
      params
    )
    res.json({ rows, total, page: p, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), pageSize: PAGE_SIZE })
  } catch (e) { console.error('[audit]', e); responderError(res, e) }
})

module.exports = router
