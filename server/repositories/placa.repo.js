// REPOSITORIO de la placa mensual — solo SQL. Ver CLAUDE.md → Placa mensual.
const db = require('../db')
const { diaLocal, momentoCobro } = require('../lib/sqlDates')

/* Cobros aprobados del Scanner (comedor) por DÍA en que se cobró, en la zona de la unidad y por
   el momento del cobro (no cuando se subió: un cobro de la cola cuenta el día que se sirvió). */
const comprasPorDia = (clientId, from, to) => {
  const dia = diaLocal(momentoCobro('p'))
  return db.allAsync(
    `SELECT ${dia} AS dia, COUNT(*) AS n
       FROM purchases p LEFT JOIN clients c ON p.client_id = c.id
      WHERE p.status = 'approved' AND p.client_id = ? AND ${dia} >= ? AND ${dia} <= ?
      GROUP BY ${dia}`, [clientId, from, to])
}

/* Comandas del hospital por DÍA DEL SERVICIO (`service_date`, un DATE ya en el calendario de la unidad):
   una por charola, o las N raciones de una comanda por cantidad (foráneos, colaciones, Hermanos y
   Residentes). Entran TODAS, vales incluidos: la placa cuenta todo lo que se entregó. */
const comandasPorDia = (clientId, from, to) =>
  db.allAsync(
    `SELECT c.service_date AS dia, SUM(COALESCE(c.bulk_qty, 1)) AS n
       FROM comandas c
      WHERE c.client_id = ? AND c.service_date >= CAST(? AS DATE) AND c.service_date <= CAST(? AS DATE)
      GROUP BY c.service_date`, [clientId, from, to])

/* ── Para el REPORTE MENSUAL DETALLADO ───────────────────────────────────────
   Las tres consultas PARTICIONAN lo mismo que cuentan `comprasPorDia` y `comandasPorDia`: cada comanda cae en
   exactamente una (`bulk_qty` NULL = por charola, NOT NULL = por cantidad) y cada cobro en la tercera, así que la
   suma del detalle de un día es la del Reporte Mensual. */

// Charolas por día, servicio, piso (texto libre: se normaliza en lib/placaDetallado) y dieta.
const charolasPorPiso = (clientId, from, to) =>
  db.allAsync(
    `SELECT c.service_date AS dia, c.meal, c.bed_number AS piso, c.diet_name AS dieta, COUNT(*) AS n,
           SUM(CASE WHEN c.vale_id IS NOT NULL THEN 1 ELSE 0 END) AS vales
       FROM comandas c
      WHERE c.client_id = ? AND c.service_date >= CAST(? AS DATE) AND c.service_date <= CAST(? AS DATE)
        AND c.bulk_qty IS NULL
      GROUP BY c.service_date, c.meal, c.bed_number, c.diet_name`, [clientId, from, to])

// Raciones de las comandas por cantidad: foráneos, colaciones, Hermanos/Residentes…
const racionesPorCantidad = (clientId, from, to) =>
  db.allAsync(
    `SELECT c.service_date AS dia, c.meal, c.bulk_concept AS concepto, SUM(c.bulk_qty) AS n
       FROM comandas c
      WHERE c.client_id = ? AND c.service_date >= CAST(? AS DATE) AND c.service_date <= CAST(? AS DATE)
        AND c.bulk_qty IS NOT NULL
      GROUP BY c.service_date, c.meal, c.bulk_concept`, [clientId, from, to])

// Cobros del Scanner por día y NOMBRE de servicio (mismo día local y mismo momento que `comprasPorDia`).
const comprasPorDiaYServicio = (clientId, from, to) => {
  const dia = diaLocal(momentoCobro('p'))
  return db.allAsync(
    `SELECT ${dia} AS dia, p.service_name AS servicio, COUNT(*) AS n
       FROM purchases p LEFT JOIN clients c ON p.client_id = c.id
      WHERE p.status = 'approved' AND p.client_id = ? AND ${dia} >= ? AND ${dia} <= ?
      GROUP BY ${dia}, p.service_name`, [clientId, from, to])
}

module.exports = { comprasPorDia, comandasPorDia, charolasPorPiso, racionesPorCantidad, comprasPorDiaYServicio }
