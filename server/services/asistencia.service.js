// ─────────────────────────────────────────────────────────────────────────
// SERVICIO del reporte de ASISTENCIA al comedor — lista de comensales.
// No conoce req/res. Devuelve { buffer, filename, folio, huella, resumen }.
//
// Un Excel de UNA hoja, una fila por empleado ACTIVO y una columna por DÍA del
// rango, con la cantidad de cobros aprobados de ese día (0 = no checó) y un TOTAL
// por empleado y por día. Sale de UNA sola consulta (asistenciaPorDia).
//
// ⚠️ "Checar" = tener un cobro APROBADO en CafeteriaMS. Un rechazo no se guarda en
// `purchases`, así que quien intentó pasar y fue rechazado sale con 0. El
// reporte lo dice en su propia hoja. Ver CLAUDE.md → Reporte de Asistencia.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')
const repo = require('../repositories/purchases.repo')
const { encabezado, tabla, pie } = require('../lib/excelBrand')
const { nuevoFolio, huellaDe } = require('../lib/folio')
const { toYmd, isValidDate } = require('../lib/dates')

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* Una columna por día: un año serían 365 columnas, ilegibles en Excel y una
   consulta enorme para quien solo tocó un campo de fecha. Tres meses sobran para
   una lista de comensales. */
const MAX_DIAS = 93

const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC']
const AVISO = 'Cada número es la cantidad de cobros aprobados del empleado ese día; 0 = no checó. '
  + 'Solo empleados activos. Un cobro rechazado no se guarda y no cuenta.'

const DIA_MS = 86_400_000
const aMs = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
const aYmd = (ms) => toYmd(new Date(ms))

/* Fecha de calendario REAL: `2026-02-30` pasa la forma pero no existe. */
const fechaReal = (s) => isValidDate(s) && aYmd(aMs(s)) === s

/* Los días del rango, de `from` a `to` inclusive. Pura. Se valida aquí, antes de
   tocar la base: un rango abierto o enorme no debe llegar a la consulta. */
function diasDelRango(from, to) {
  if (!fechaReal(from) || !fechaReal(to))
    throw httpError(400, 'Elige el rango de fechas (Desde y Hasta): el reporte lleva una columna por día.')
  if (aMs(from) > aMs(to))
    throw httpError(400, 'La fecha «Desde» no puede ser posterior a «Hasta».')
  const n = Math.round((aMs(to) - aMs(from)) / DIA_MS) + 1
  if (n > MAX_DIAS)
    throw httpError(400, `El rango tiene ${n} días y el máximo es ${MAX_DIAS}: el reporte lleva una columna por día.`)
  return Array.from({ length: n }, (_, i) => aYmd(aMs(from) + i * DIA_MS))
}

/* «17/NOV». Dentro de 93 días no se repite día y mes. */
const etiquetaDia = (ymd) => `${ymd.slice(8, 10)}/${MESES[+ymd.slice(5, 7) - 1]}`

/* Filas (empleado, día) → matriz empleado × día. Pura: es lo que garantiza que
   el TOTAL de cada empleado sea la suma de sus días y el gran total, la suma de
   todo. Un día fuera del rango (no debería llegar) se ignora en vez de romper. */
function armarMatriz(filas, dias) {
  const columna = new Map(dias.map((d, i) => [d, i]))
  const porEmpleado = new Map()
  for (const f of filas) {
    let e = porEmpleado.get(f.id)
    if (!e) {
      e = { numero: f.employee_number, nombre: f.name, area: f.department || '',
            porDia: new Array(dias.length).fill(0), total: 0 }
      porEmpleado.set(f.id, e)
    }
    const i = f.dia == null ? undefined : columna.get(toYmd(f.dia))
    const n = Number(f.cobros) || 0
    if (i !== undefined && n > 0) { e.porDia[i] += n; e.total += n }
  }
  const empleados = [...porEmpleado.values()]          // el SQL ya los trae en orden
  const totalesPorDia = dias.map((_, i) => empleados.reduce((s, e) => s + e.porDia[i], 0))
  const granTotal = totalesPorDia.reduce((s, n) => s + n, 0)
  return { empleados, totalesPorDia, granTotal }
}

async function buildAsistenciaReport({ clientId, from, to, usuario }) {
  /* Es de UNA unidad: con "todos los clientes" mezclaría padrones. */
  if (!clientId) throw httpError(400, 'Elige una unidad: este reporte se arma por empresa.')
  const dias = diasDelRango(from, to)

  const filas = await repo.asistenciaPorDia({ clientId, from, to })
  const { empleados, totalesPorDia, granTotal } = armarMatriz(filas, dias)
  const c = await repo.getClientName(clientId)
  const cliente = c?.name || '—'
  const folio = nuevoFolio()

  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Asistencia')
  const cols = 3 + dias.length + 1
  // soloIcono: el logo horizontal trae «el operador» en blanco y se pierde sobre la fila blanca
  encabezado(ws, { cols, cliente, from, to, titulo: 'Lista de comensales', soloIcono: true })

  const filaNota = ws.rowCount + 1
  ws.mergeCells(filaNota, 1, filaNota, cols)
  const nota = ws.getCell(filaNota, 1)
  nota.value = AVISO
  nota.font = { size: 8, italic: true, name: 'Arial' }
  nota.alignment = { wrapText: true, vertical: 'middle' }
  ws.getRow(filaNota).height = 24

  const h = filaNota + 1                                // fila del encabezado de la tabla
  tabla(ws, {
    headers: ['ID', 'NOMBRE COMPLETO', 'ÁREA', ...dias.map(etiquetaDia), 'TOTAL'],
    aligns:  ['left', 'left', 'left', ...dias.map(() => 'center'), 'center'],
    filas:   empleados.map(e => [e.numero, e.nombre, e.area, ...e.porDia, e.total]),
    total:   ['TOTAL', '', '', ...totalesPorDia, granTotal],
    acento:  [0],
  })
  ws.columns = [{ width: 14 }, { width: 38 }, { width: 24 }, ...dias.map(() => ({ width: 8 })), { width: 9 }]
  // Quedan fijos el encabezado y las tres columnas de identidad al desplazarse
  ws.views = [{ state: 'frozen', xSplit: 3, ySplit: h }]
  ws.autoFilter = { from: { row: h, column: 1 }, to: { row: h + empleados.length, column: cols } }

  pie(ws, { cols, usuario, folio })

  const buffer = await wb.xlsx.writeBuffer()
  const seguro = (s) => String(s || '').replace(/[^0-9A-Za-z_-]/g, '')
  const filename = `asistencia_comedor_${seguro(from)}_${seguro(to)}.xlsx`
  return {
    buffer, filename, folio, huella: huellaDe(buffer),
    resumen: {
      empleados: empleados.length,
      conConsumo: empleados.filter(e => e.total > 0).length,
      sinConsumo: empleados.filter(e => e.total === 0).length,
      dias: dias.length, cobros: granTotal,
    },
  }
}

module.exports = { buildAsistenciaReport, armarMatriz, diasDelRango, etiquetaDia, MAX_DIAS }
