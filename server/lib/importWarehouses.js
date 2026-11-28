/**
 * Carga el catálogo de almacenes (data/whs_clients.json) a la tabla de empresas.
 * Casa por 'code' para no duplicar. Los existentes se actualizan al tipo/grupo/
 * estado del catálogo (el catálogo es la fuente de verdad). Habilita
 * employee_number por default en los nuevos.
 *
 * Recibe el módulo db (getAsync, runAsync, CLIENTS_TABLE). Devuelve
 * { created, updated, total }.
 */
const list = require('../data/whs_clients.json')
const { tiene } = require('./modulos')

async function importWarehouses(db) {
  const result = { created: 0, updated: 0, total: list.length }
  for (const c of list) {
    const existing = await db.getAsync(
      `SELECT id, type FROM ${db.CLIENTS_TABLE} WHERE code = ?`, [c.code]
    )
    if (existing) {
      /* No se renombra ni se duplica; el catálogo define tipo/grupo/estado.
         🚨 Salvo que la unidad YA incluya el tipo del catálogo: una unidad
         'comedor,hospital' es una decisión del operador que EXTIENDE al catálogo, y
         reimportar la dejaba en 'hospital' sin avisar. Si no lo incluye, el
         catálogo sigue mandando como siempre. */
      const tipo = tiene(existing.type, c.type) ? existing.type : c.type
      await db.runAsync(
        `UPDATE ${db.CLIENTS_TABLE} SET type = ?, group_name = ?, state = ? WHERE id = ?`,
        [tipo, c.group, c.state, existing.id]
      )
      result.updated++
    } else {
      const r = await db.runAsync(
        `INSERT INTO ${db.CLIENTS_TABLE} (name, code, type, group_name, state) VALUES (?, ?, ?, ?, ?)`,
        [c.name, c.code, c.type, c.group, c.state]
      )
      await db.runAsync(
        `IF NOT EXISTS (SELECT 1 FROM client_scan_methods WHERE client_id=? AND method='employee_number')
           INSERT INTO client_scan_methods (client_id, method, enabled) VALUES (?, 'employee_number', 1)`,
        [r.lastID, r.lastID]
      )
      result.created++
    }
  }
  return result
}

module.exports = { importWarehouses }
