const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const db      = require('../db')
const { auth, scopeClient } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')

const { diaLocal, horaLocal, hoyLocal, joinCliente } = require('../lib/sqlDates')

const JOIN_CLI  = joinCliente('p')
const DIA_COBRO = diaLocal('p.created_at')
const HOY       = hoyLocal()
const MES_COBRO = horaLocal('p.created_at')
const MES_HOY   = horaLocal('GETDATE()')

router.get('/', auth, requireFeature(F.DASHBOARD), async (req, res) => {
  try {
    const clientId       = scopeClient(req)
    const filterClientId = clientId ?? (req.query.client_id ? Number(req.query.client_id) : null)

    const cond = filterClientId ? ' AND p.client_id=?' : ''
    const args = filterClientId ? [filterClientId] : []

    const [today, week, month, byService, byClient, recent] = await Promise.all([
      db.getAsync(
        `SELECT COUNT(*) as count, ISNULL(SUM(p.price),0) as total
         FROM purchases p ${JOIN_CLI}
         WHERE p.status='approved' AND ${DIA_COBRO}=${HOY}${cond}`, args),

      db.getAsync(
        `SELECT COUNT(*) as count, ISNULL(SUM(p.price),0) as total
         FROM purchases p ${JOIN_CLI}
         WHERE p.status='approved'
           AND ${DIA_COBRO} >= DATEADD(WEEK,DATEDIFF(WEEK,0,${HOY}),0)${cond}`, args),

      db.getAsync(
        `SELECT COUNT(*) as count, ISNULL(SUM(p.price),0) as total
         FROM purchases p ${JOIN_CLI}
         WHERE p.status='approved'
           AND YEAR(${MES_COBRO})=YEAR(${MES_HOY})
           AND MONTH(${MES_COBRO})=MONTH(${MES_HOY})${cond}`, args),

      db.allAsync(
        `SELECT p.service_name, COUNT(*) as count, ISNULL(SUM(p.price),0) as total
         FROM purchases p ${JOIN_CLI}
         WHERE p.status='approved' AND ${DIA_COBRO}=${HOY}${cond}
         GROUP BY p.service_name ORDER BY total DESC`, args),

      clientId
        ? Promise.resolve([])
        : db.allAsync(
          `SELECT c.name as client_name, COUNT(*) as count, ISNULL(SUM(p.price),0) as total
           FROM purchases p ${JOIN_CLI}
           WHERE p.status='approved' AND ${DIA_COBRO}=${HOY}
           GROUP BY c.name ORDER BY total DESC`, []),

      db.allAsync(
        `SELECT TOP 8 p.created_at, p.employee_name, p.employee_number,
           p.service_name, p.price, c.name as client_name
         FROM purchases p LEFT JOIN clients c ON p.client_id=c.id
         WHERE p.status='approved'${cond}
         ORDER BY p.created_at DESC`, args),
    ])

    res.json({ today, week, month, byService, byClient, recent })
  } catch (e) { responderError(res, e) }
})

module.exports = router
