// ─────────────────────────────────────────────────────────────────────────
// SQL de la recepción de charolas (Frente 3). Solo queries.
// ─────────────────────────────────────────────────────────────────────────
const db = require('../db')

/* 🚨 Se cuentan CHAROLAS, no comandas: una con `double_tray` son dos, y una
   colación son `bulk_qty`. Contarlas de a una haría aparecer como faltante
   cada entrega con doble charola.
   `dobleSiempre` es para las áreas de pediatría, donde va una charola al
   paciente y otra al acompañante sin que nadie lo marque: sin esto, TODAS sus
   entregas saldrían como si faltara la mitad. */
const contarEnviadas = (clientId, date, meal, department, dobleSiempre = false) =>
  db.getAsync(
    `SELECT ISNULL(SUM(
              CASE WHEN bulk_qty IS NOT NULL THEN bulk_qty
                   WHEN double_tray = 1 OR ? = 1 THEN 2
                   ELSE 1 END), 0) AS n
       FROM comandas
      WHERE client_id=? AND service_date=CAST(? AS DATE) AND meal=? AND department=?`,
    [dobleSiempre ? 1 : 0, clientId, date, meal, department]).then(r => r?.n ?? 0)

// Censo activo del área ese día. Es la cifra que el encargado SÍ puede verificar.
const contarPacientes = (clientId, date, department) =>
  db.getAsync(
    `SELECT COUNT(*) AS n FROM patients
      WHERE client_id=? AND department=? AND active=1
        AND admitted_at <= CAST(? AS DATE)
        AND (discharged_at IS NULL OR CAST(discharged_at AS DATE) >= CAST(? AS DATE))`,
    [clientId, department, date, date]).then(r => r?.n ?? 0)

const buscar = (clientId, date, meal, department) =>
  db.getAsync(
    `SELECT * FROM tray_receipts
      WHERE client_id=? AND service_date=CAST(? AS DATE) AND meal=? AND department=?`,
    [clientId, date, meal, department])

const insertar = (e) =>
  db.runAsync(
    `INSERT INTO tray_receipts
       (client_id, service_date, meal, department, patients, sent, received, reason, notes,
        received_by, signature, delivered_by, delivered_by_name, signed_at)
     VALUES (?, CAST(? AS DATE), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [e.client_id, e.service_date, e.meal, e.department, e.patients, e.sent, e.received,
     e.reason, e.notes, e.received_by, e.signature, e.delivered_by, e.delivered_by_name, e.signed_at])

/* Listado del día. La FIRMA no se trae: son imágenes y el listado no las pinta;
   se piden por separado al abrir una entrega concreta. */
const listar = (clientId, date) =>
  db.allAsync(
    `SELECT id, service_date, meal, department, patients, sent, received, reason, notes,
            received_by, delivered_by_name, signed_at, created_at
       FROM tray_receipts
      WHERE client_id=? AND service_date=CAST(? AS DATE)
      ORDER BY meal, department`,
    [clientId, date])

/* Rango de fechas, para responder "¿cuántas diferencias hubo este mes?" y
   "¿qué área falla más seguido?" — que es la causa raíz que promete el Frente 3
   y que día por día nadie iba a extraer a mano. Sin la firma: se pide aparte. */
const historial = (clientId, { from, to, meal, department }) => {
  let w = 'WHERE client_id=? AND service_date BETWEEN CAST(? AS DATE) AND CAST(? AS DATE)'
  const p = [clientId, from, to]
  if (meal)       { w += ' AND meal=?';       p.push(meal) }
  if (department) { w += ' AND department=?'; p.push(department) }
  return db.allAsync(
    `SELECT id, service_date, meal, department, patients, sent, received, reason, notes,
            received_by, delivered_by_name, signed_at, created_at
       FROM tray_receipts ${w}
      ORDER BY service_date DESC, department, meal`, p)
}

const firmaDe = (clientId, id) =>
  db.getAsync('SELECT signature FROM tray_receipts WHERE id=? AND client_id=?', [id, clientId])

module.exports = { contarEnviadas, contarPacientes, buscar, insertar, listar, historial, firmaDe }
