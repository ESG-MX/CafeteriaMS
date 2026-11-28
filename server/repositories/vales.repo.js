// ─────────────────────────────────────────────────────────────────────────
// REPOSITORIO de vales — solo SQL. Ver docs/BACKLOG.md → U20.
// La cabecera (folio + firma) vive en `vales`; las comandas que genera el vale las
// inserta `comandas.repo.insertComanda` y se ligan con `comandas.vale_id`.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

// Último consecutivo de la unidad ({ n: null } si todavía no hay vales).
const ultimoFolio = (clientId) =>
  db.getAsync('SELECT MAX(folio_num) AS n FROM vales WHERE client_id = ?', [clientId])

/* La unicidad (client_id, folio_num) la hace cumplir la restricción UQ_vales_folio:
   si dos registros toman el mismo número, SQL Server rechaza uno (2627). */
const insertVale = (v) =>
  db.runAsync(
    `INSERT INTO vales
       (client_id, kind, folio_num, folio, service_date, authorized_by, signature, created_by, created_by_name)
     VALUES (?, ?, ?, ?, CAST(? AS DATE), ?, ?, ?, ?)`,
    [v.client_id, v.kind, v.folio_num, v.folio, v.service_date, v.authorized_by, v.signature,
     v.created_by ?? null, v.created_by_name ?? null])

/* Deshace una cabecera que se quedó SIN comandas (fallo a mitad del guardado). */
const borrarVale = (id) => db.runAsync('DELETE FROM vales WHERE id = ?', [id])

/* Los vales de un día SIN la firma: pesa cientos de KB y casi nunca se mira, así que
   va por su propio endpoint (mismo criterio que la firma de Recepción). */
const valesDelDia = (clientId, fecha, kind = null) =>
  db.allAsync(
    `SELECT id, kind, folio, service_date, authorized_by, created_by_name, created_at,
            CASE WHEN signature IS NULL OR signature = '' THEN 0 ELSE 1 END AS tiene_firma
       FROM vales
      WHERE client_id = ? AND service_date = CAST(? AS DATE)${kind ? ' AND kind = ?' : ''}
      ORDER BY id DESC`,
    kind ? [clientId, fecha, kind] : [clientId, fecha])

/* Resumen de lo que generó cada vale: de pacientes sale una fila por (comida, piso,
   dieta) con cuántas charolas; de foráneos, una por comida con su cantidad. */
const lineasDe = (ids) =>
  ids.length
    ? db.allAsync(
        `SELECT vale_id, meal, bed_number, diet_name, bulk_qty, COUNT(*) AS n,
                MAX(comments) AS nota   -- agregada, fuera del GROUP BY: solo la usan los foráneos
           FROM comandas
          WHERE vale_id IN (${ids.map(() => '?').join(',')})
          GROUP BY vale_id, meal, bed_number, diet_name, bulk_qty
          ORDER BY vale_id, meal, bed_number, diet_name`, ids)
    : Promise.resolve([])

const firmaDe = (id, clientId) =>
  db.getAsync('SELECT signature FROM vales WHERE id = ? AND client_id = ?', [id, clientId])

module.exports = { ultimoFolio, insertVale, borrarVale, valesDelDia, lineasDe, firmaDe }
