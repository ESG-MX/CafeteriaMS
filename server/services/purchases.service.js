// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de compras (comedor) — historial, consumo y los dos reportes Excel.
// No conoce req/res. Devuelve datos, o { buffer, filename } para los reportes.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')
const repo = require('../repositories/purchases.repo')
const { toYmd } = require('../lib/dates')
const clientsRepo = require('../repositories/clients.repo')

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* Paleta compartida (lib/excelBrand.js). ⚠️ Este archivo NO adopta el
   encabezado ni las tablas de esa librería a propósito: el **Cierre de Mes**
   reproduce un formato del CLIENTE —"Orden de suministro", con folio y
   firmas— que Demo Company A ya recibe y firma en producción. Solo se comparte el
   color. Ver CLAUDE.md → Identidad de los Excel. */
const { NAVY, ORANGE, WHITE, GRAY1, GRAY2, LIGHT_ORANGE } = require('../lib/excelBrand')

const IVA_RATE = 0.16

/* Cobro registrado por encima del límite (la terminal no pudo validarlo, ver
   CLAUDE.md → Cobros excedentes). Se identifica en el entregable en vez de
   sumarse en silencio: la decisión de Finanzas fue registrarlo para que el
   cliente decida si lo paga, y eso solo funciona si lo ve. */
const esExcedente = (r) => Number(r?.over_limit) === 1
const EXCEDENTE = 'Excedente (sin conexión)'

/* 🚨 Alcance por empresa. `admin_empresa` y demás roles quedan clavados a la
   empresa de su token; solo `super_admin` puede pedir otra o pedir todas.
   Es lo único que impide que una cuenta baje la nómina de un cliente ajeno. */
function scopeOf(user, queryClientId) {
  if (user.role !== 'super_admin') return user.client_id
  return queryClientId ? Number(queryClientId) : null
}

/* Nombre de la empresa para el encabezado. Si hay filas sale de ellas; si el
   reporte salió vacío pero se filtró por empresa, se busca en la BD para no
   mostrar '—'. Sin filtro de empresa → 'Todas'. */
async function resolveCompanyName(clientId, rows) {
  if (!clientId) return 'Todas'
  if (rows[0]?.client_name) return rows[0].client_name
  const c = await repo.getClientName(clientId)
  return c?.name || '—'
}

// ── Estilos ──────────────────────────────────────────────────────────────
const fill = (cell, argb) => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } } }

function styleHeader(cell) {
  fill(cell, NAVY)
  cell.font = { bold: true, color: { argb: WHITE }, size: 10, name: 'Arial' }
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: false }
  cell.border = { bottom: { style: 'medium', color: { argb: ORANGE } } }
}
function styleTitle(cell, fontSize = 14) {
  fill(cell, NAVY)
  cell.font = { bold: true, color: { argb: WHITE }, size: fontSize, name: 'Arial' }
  cell.alignment = { horizontal: 'center', vertical: 'middle' }
}
function styleMeta(cell) {
  fill(cell, LIGHT_ORANGE)
  cell.font = { size: 9, name: 'Arial', color: { argb: NAVY } }
  cell.alignment = { vertical: 'middle' }
}
function styleMetaLabel(cell) {
  styleMeta(cell)
  cell.font = { bold: true, size: 9, name: 'Arial', color: { argb: NAVY } }
}
function styleData(cell, isEven) {
  fill(cell, isEven ? GRAY1 : GRAY2)
  cell.font = { size: 9, name: 'Arial' }
  cell.alignment = { vertical: 'middle' }
  cell.border = { bottom: { style: 'hair', color: { argb: 'DDDDDD' } } }
}
function styleTotal(cell) {
  fill(cell, NAVY)
  cell.font = { bold: true, color: { argb: WHITE }, size: 10, name: 'Arial' }
  cell.alignment = { horizontal: 'center', vertical: 'middle' }
}
function styleTotalAmount(cell) {
  fill(cell, ORANGE)
  cell.font = { bold: true, color: { argb: WHITE }, size: 11, name: 'Arial' }
  cell.alignment = { horizontal: 'center', vertical: 'middle' }
  cell.numFmt = '"$"#,##0.00'
}

// Encabezado común de los dos reportes (título + subtítulo)
function encabezado(ws, subtitulo, cols) {
  ws.mergeCells(1, 1, 1, cols)
  styleTitle(ws.getCell(1, 1))
  ws.getCell(1, 1).value = 'CAFETERIAMS'
  ws.getRow(1).height = 32

  ws.mergeCells(2, 1, 2, cols)
  const sub = ws.getCell(2, 1)
  sub.value = subtitulo
  fill(sub, ORANGE)
  sub.font = { bold: true, color: { argb: WHITE }, size: 11, name: 'Arial' }
  sub.alignment = { horizontal: 'center', vertical: 'middle' }
  ws.getRow(2).height = 22
}

function tituloSeccion(ws, texto, cols) {
  const r = ws.addRow([texto])
  ws.mergeCells(r.number, 1, r.number, cols)
  const cell = ws.getCell(r.number, 1)
  fill(cell, NAVY)
  cell.font = { bold: true, color: { argb: ORANGE }, size: 10, name: 'Arial' }
  cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
  r.height = 20
  return r
}

// ── Historial ────────────────────────────────────────────────────────────
/* El histórico manda: si la compra guardó el nombre de la empresa, ese se
   respeta aunque se haya renombrado; una fila vieja sin él usa el actual. */
async function listHistory(filtros) {
  const rows = await repo.history(filtros)
  return rows.map(({ current_client_name, ...p }) => ({
    ...p,
    client_name: p.client_name || current_client_name,
  }))
}

/* ── Consumo ──────────────────────────────────────────────────────────────
   Petición del cliente (sep-2026): el total diario DESGLOSADO por tipo de
   servicio, no solo el total. Antes había que abrir el Desglosado para saber
   cuántos desayunos y cuántas comidas hubo un día.

   🚨 Los servicios salen de los DATOS, no de una lista fija. Es tentador
   cablear desayuno/comida/cena —así lo pidió el cliente— pero el catálogo es
   por unidad y Demo Company A tiene más (Desayuno Personal, Desayuno Sores…). Con
   tres columnas fijas, el resto desaparecería en silencio y los totales no
   cuadrarían con el desglose. */
async function consumo(filtros) {
  const filas = await repo.consumoByDayService(filtros)
  const nombre = (f) => f.service_name ?? 'Sin servicio'

  const servicios = [...new Set(filas.map(nombre))].sort((a, b) => a.localeCompare(b, 'es'))

  /* ⚠️ `toYmd`: el CAST(... AS DATE) llega como objeto Date, y agrupar por el
     objeto no dedupe — cada fila tendría identidad propia. */
  const dias = new Map()
  for (const f of filas) {
    const dia = toYmd(f.dia)
    if (!dias.has(dia)) dias.set(dia, { dia, cantidad: 0, total: 0, porServicio: {} })
    const d = dias.get(dia)
    const cant = Number(f.cantidad) || 0
    const monto = Number(f.total) || 0
    d.cantidad += cant
    d.total += monto
    /* Cantidad Y monto por servicio: la pantalla filtra por servicio y tiene
       que poder mostrar las mismas dos columnas de siempre. */
    const y = d.porServicio[nombre(f)] || { cantidad: 0, total: 0 }
    d.porServicio[nombre(f)] = { cantidad: y.cantidad + cant, total: +(y.total + monto).toFixed(2) }
  }

  const byService = servicios.map(s => {
    const propias = filas.filter(f => nombre(f) === s)
    return {
      service_name: s,
      cantidad: propias.reduce((n, f) => n + (Number(f.cantidad) || 0), 0),
      total: +propias.reduce((n, f) => n + (Number(f.total) || 0), 0).toFixed(2),
    }
  })

  const byDay = [...dias.values()].map(d => ({ ...d, total: +d.total.toFixed(2) }))
  return { servicios, byDay, byService }
}

/* Quién consumió qué, paginado. Es la vista que Demo Company A tenía en el sistema
   anterior ("Reporte Colaboradores") y que se pidió de vuelta.

   🚨 La bandera se revisa AQUÍ, no solo en la pantalla: esconder una tabla en
   React no impide llamar al endpoint. `super_admin` la ve siempre — opera todas
   las unidades; al gestor del cliente se la habilita el operador por unidad.

   ⚠️ Solo lo APROBADO. La vista operativa (Historial) muestra además rechazados
   y excedentes, y eso abre preguntas que el cliente no tiene por qué resolver. */
async function consumoDetalle(user, filtros) {
  if (user.role !== 'super_admin') {
    const unidad = await clientsRepo.getById(filtros.clientId)
    if (!unidad?.shows_employee_detail)
      throw httpError(403, 'Esta unidad no tiene habilitado el detalle por colaborador')
  }

  const pageSize = repo.DETALLE_PAGE
  const { total } = await repo.detalleCount(filtros)
  const pages = Math.max(1, Math.ceil((total || 0) / pageSize))
  // Una página fuera de rango devolvería vacío y parecería que no hay datos
  const page = Math.min(Math.max(1, Number(filtros.page) || 1), pages)
  const rows = await repo.detalleRows(filtros, (page - 1) * pageSize)
  return { page, pages, total: total || 0, pageSize, rows }
}

// ── Reporte Desglosado ───────────────────────────────────────────────────
// Resumen por servicio + una fila por transacción.
/* Los vales de FORÁNEOS se cobran por comedor, así que entran aquí junto a los cobros del
   Scanner (una fila por cargo; ver purchases.repo → foraneosRows). Cada fila lleva `qty` (un
   cobro vale 1; un foráneo, las raciones del vale) y `monto` (precio × cantidad). El resumen se
   agrupa por NOMBRE de servicio: «Comida» del Scanner y «Comida» de un vale suman en el mismo
   renglón, así que salen a lo más N renglones para N servicios. */
const SIN_SERVICIO = 'Sin servicio asignar'

const comoCobro = (r) => ({ ...r, qty: 1, monto: Number(r.price) })

const comoForanea = (r) => {
  const qty = Number(r.qty) || 0
  const precio = Number(r.service_price) || 0
  return {
    id: `F${r.comanda_id}`, created_at: r.created_at, local_created_at: r.local_created_at,
    client_name: r.client_name, employee_number: '—',
    employee_name: `Foráneos${r.vale_folio ? ` · ${r.vale_folio}` : ''}`,
    service_name: r.service_name || SIN_SERVICIO, price: precio, qty, monto: precio * qty,
    esForaneo: true,
  }
}

const momentoDe = (r) => new Date(r.local_created_at ?? r.created_at).getTime() || 0

/* Lo que dice la columna Estado. «Aprobado» a secas cabe en 12; con la marca de un vale de foráneos o de
   un excedente el texto es más largo y salía cortado, así que el ancho sigue al texto más largo. */
const estadoDe = (r) =>
  esExcedente(r) ? `Aprobado · ${EXCEDENTE}` : (r.esForaneo ? 'Aprobado · Vale foráneos' : 'Aprobado')

async function buildDetailReport({ clientId, from, to }) {
  const compras  = (await repo.detailRows({ clientId, from, to })).map(comoCobro)
  const foraneos = (await repo.foraneosRows({ clientId, from, to })).map(comoForanea)
  // Sin foráneos el orden es el de siempre; con ellos se intercalan por fecha.
  const rows = foraneos.length
    ? [...compras, ...foraneos].sort((a, b) => momentoDe(a) - momentoDe(b))
    : compras
  const companyName = await resolveCompanyName(clientId, rows)

  const svcMap = {}
  rows.forEach(r => {
    if (!svcMap[r.service_name]) svcMap[r.service_name] = { cantidad: 0, total: 0 }
    svcMap[r.service_name].cantidad += r.qty
    svcMap[r.service_name].total += r.monto
  })
  const svcSummary = Object.entries(svcMap).sort((a, b) => a[0].localeCompare(b[0]))
  const grandQty   = rows.reduce((s, r) => s + r.qty, 0)
  const grandTotal = rows.reduce((s, r) => s + r.monto, 0)
  const excedentes = rows.filter(esExcedente)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Detalle')
  const COLS = 9
  // 12 es lo de siempre; solo crece si algún estado es más largo (con cero marcas el reporte no cambia)
  const anchoEstado = Math.max(12, ...rows.map(r => estadoDe(r).length + 2))

  encabezado(ws, 'Reporte Desglosado de Transacciones', COLS)

  ws.addRow(['Empresa:', companyName, '',
             'Período:', (from || '—') + '  →  ' + (to || '—'), '',
             'Total registros:', rows.length, ''])
  ws.getRow(3).height = 20
  ;[1, 4, 7].forEach(c => styleMetaLabel(ws.getCell(3, c)))
  ;[2, 5, 8].forEach(c => styleMeta(ws.getCell(3, c)))
  ws.mergeCells(3, 2, 3, 3); ws.mergeCells(3, 5, 3, 6); ws.mergeCells(3, 8, 3, 9)
  ws.addRow([]).height = 6

  // ── Sección 1: resumen por servicio ──
  tituloSeccion(ws, 'RESUMEN POR SERVICIO', COLS)

  const sumHeaderRow = ws.addRow(['', '', '', '', '', 'Servicio', 'Cantidad', 'Monto Total', ''])
  sumHeaderRow.height = 18
  ;[6, 7, 8].forEach(c => styleHeader(ws.getCell(sumHeaderRow.number, c)))
  ws.mergeCells(sumHeaderRow.number, 1, sumHeaderRow.number, 5)

  svcSummary.forEach(([svcName, { cantidad, total }], idx) => {
    const r = ws.addRow(['', '', '', '', '', svcName, cantidad, total, ''])
    r.height = 18
    const isEven = idx % 2 === 0
    r.eachCell({ includeEmpty: true }, (cell, col) => {
      if (col >= 6 && col <= 8) {
        styleData(cell, isEven)
        if (col === 7) cell.alignment.horizontal = 'center'
        if (col === 8) { cell.numFmt = '"$"#,##0.00'; cell.alignment.horizontal = 'right' }
      }
    })
    ws.mergeCells(r.number, 1, r.number, 5)
  })

  const sumTotRow = ws.addRow(['', '', '', '', '', '', grandQty, grandTotal, ''])
  sumTotRow.height = 22
  ws.mergeCells(sumTotRow.number, 1, sumTotRow.number, 5)
  styleTotal(ws.getCell(sumTotRow.number, 1))
  ws.getCell(sumTotRow.number, 1).value = 'TOTAL'
  styleTotal(ws.getCell(sumTotRow.number, 7))
  ws.getCell(sumTotRow.number, 7).alignment = { horizontal: 'center', vertical: 'middle' }
  styleTotalAmount(ws.getCell(sumTotRow.number, 8))
  styleTotal(ws.getCell(sumTotRow.number, 9))

  /* Solo aparece si los hay: con cero excedentes —el caso de hoy en todas las
     unidades— el reporte sale idéntico al que ya reciben. */
  if (excedentes.length) {
    const exTot = excedentes.reduce((sum, r) => sum + Number(r.price), 0)
    const r = ws.addRow(['', '', '', '', '', `De los cuales, ${EXCEDENTE.toLowerCase()}:`,
                         excedentes.length, exTot, ''])
    r.height = 18
    ;[6, 7, 8].forEach(c => styleMeta(ws.getCell(r.number, c)))
    ws.getCell(r.number, 7).alignment = { horizontal: 'center', vertical: 'middle' }
    ws.getCell(r.number, 8).numFmt = '"$"#,##0.00'
    ws.mergeCells(r.number, 1, r.number, 5)
  }
  ws.addRow([]).height = 10

  // ── Sección 2: detalle transacción por transacción ──
  tituloSeccion(ws, 'DETALLE DE TRANSACCIONES', COLS)

  const headers = ['ID', 'Fecha / Hora', 'Empresa', 'No. Empleado', 'Empleado',
                   'Servicio', 'Cantidad', 'Monto', 'Estado']
  const headerRow = ws.addRow(headers)
  headerRow.height = 22
  headers.forEach((_, i) => styleHeader(ws.getCell(headerRow.number, i + 1)))
  const detDataStart = headerRow.number + 1

  rows.forEach((r, idx) => {
    const isEven = idx % 2 === 0
    /* `local_created_at` ya viene corrido a la zona de la unidad, así que se
       formatea en UTC: con la zona del proceso Node (UTC en Azure) se le
       aplicaría el desfase dos veces. */
    const d = new Date(r.local_created_at ?? r.created_at)
    const fechaStr = isNaN(d) ? r.created_at : d.toLocaleString('es-MX', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC',
    })
    const dataRow = ws.addRow([
      r.id, fechaStr, r.client_name, r.employee_number,
      r.employee_name, r.service_name, r.qty, r.monto,
      estadoDe(r),
    ])
    dataRow.height = 18
    dataRow.eachCell({ includeEmpty: true }, (cell, col) => {
      styleData(cell, isEven)
      if ([1, 4, 7].includes(col)) cell.alignment.horizontal = 'center'
      if (col === 8) { cell.numFmt = '"$"#,##0.00'; cell.alignment.horizontal = 'right' }
      if (col === 9) {
        cell.font = { ...cell.font, color: { argb: '1A7C3E' } }
        cell.alignment.horizontal = 'center'
      }
    })
  })

  ws.addRow([]).height = 6
  const totalRow = ws.addRow(['', '', '', '', '', '', grandQty, grandTotal, ''])
  const trn = totalRow.number
  ws.mergeCells(trn, 1, trn, 6)
  styleTotal(ws.getCell(trn, 1))
  ws.getCell(trn, 1).value = 'TOTAL GENERAL'
  styleTotal(ws.getCell(trn, 7))
  ws.getCell(trn, 7).alignment = { horizontal: 'center', vertical: 'middle' }
  // Fórmula viva para que el cliente pueda auditar la suma en el propio Excel
  ws.getCell(trn, 8).value = rows.length > 0 ? { formula: `SUM(H${detDataStart}:H${trn - 2})` } : 0
  styleTotalAmount(ws.getCell(trn, 8))
  styleTotal(ws.getCell(trn, 9))
  ws.getCell(trn, 9).value = `${rows.length} cobros`
  totalRow.height = 24

  ws.columns = [{ width: 7 }, { width: 20 }, { width: 18 }, { width: 16 }, { width: 28 },
                { width: 16 }, { width: 11 }, { width: 14 }, { width: anchoEstado }]

  return { buffer: await wb.xlsx.writeBuffer(), filename: 'reporte_detalle.xlsx' }
}

/* Los cargos de foráneos, en la forma de una fila del Cierre de Mes: una por (empresa, servicio),
   con las raciones y el importe sumados. */
function agruparForaneos(filas) {
  const por = new Map()
  for (const f of filas) {
    const servicio = f.service_name || SIN_SERVICIO
    const llave = `${f.client_name}||${servicio}`
    if (!por.has(llave)) por.set(llave, {
      client_name: f.client_name, employee_number: '—', employee_name: 'Foráneos (vales)',
      service_name: servicio, cantidad: 0, total: 0,
    })
    const g = por.get(llave)
    const qty = Number(f.qty) || 0
    g.cantidad += qty
    g.total += (Number(f.service_price) || 0) * qty
  }
  return [...por.values()].sort((a, b) =>
    String(a.client_name).localeCompare(String(b.client_name)) || a.service_name.localeCompare(b.service_name))
}

// ── Reporte Cierre de Mes ────────────────────────────────────────────────
// Documento formal: encabezado de orden de suministro, IVA y firmas.
async function buildPayrollReport({ clientId, from, to }) {
  /* Un excedente va en su PROPIO renglón: el repositorio ya lo separa del
     agrupado, aquí solo se nombra. Sumarlo con los normales lo facturaría sin
     que nadie pudiera objetarlo, que es justo lo contrario de la decisión. */
  const empleados = (await repo.payrollRows({ clientId, from, to }))
    .map(r => esExcedente(r) ? { ...r, service_name: `${r.service_name} — ${EXCEDENTE}` } : r)
  /* Los vales de FORÁNEOS se cobran por comedor: van al final como un bloque propio, «Foráneos
     (vales)», sin número de empleado y agrupados por servicio. Suman a las cantidades, al subtotal
     y al IVA (es lo que se factura), pero no cuentan como empleados. Sin vales de foráneos el
     documento sale idéntico al de siempre. */
  const foraneos = agruparForaneos(await repo.foraneosRows({ clientId, from, to }))
  const rows = [...empleados, ...foraneos]
  const companyName = await resolveCompanyName(clientId, rows)

  const grandQty   = rows.reduce((s, r) => s + Number(r.cantidad), 0)
  const grandTotal = rows.reduce((s, r) => s + Number(r.total), 0)
  const svcNames   = [...new Set(rows.map(r => r.service_name))].join(' / ') || '—'
  const numEmpleados = new Set(empleados.map(r => r.employee_number)).size

  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Cierre de Mes')
  const COLS = 6

  const docBorder = {
    top:    { style: 'thin', color: { argb: 'BBBBBB' } },
    left:   { style: 'thin', color: { argb: 'BBBBBB' } },
    bottom: { style: 'thin', color: { argb: 'BBBBBB' } },
    right:  { style: 'thin', color: { argb: 'BBBBBB' } },
  }
  const applyDocStyle = (cell, bold = false) => {
    cell.font      = { name: 'Arial', size: 9, bold }
    cell.alignment = { vertical: 'middle', wrapText: false }
    cell.border    = docBorder
  }

  encabezado(ws, 'Reporte Cierre de Mes', COLS)

  ws.addRow(['Empresa:', companyName, 'Período:', (from || '—') + '  →  ' + (to || '—'),
             'Empleados:', numEmpleados])
  ws.getRow(3).height = 20
  ;[1, 3, 5].forEach(c => styleMetaLabel(ws.getCell(3, c)))
  ;[2, 4, 6].forEach(c => styleMeta(ws.getCell(3, c)))
  ws.addRow([]).height = 4

  // ── Encabezado del documento (formato del cliente) ──
  const r5 = ws.addRow(['', '', '', '', 'NO. DE FOLIO:', ''])
  ws.mergeCells(r5.number, 1, r5.number, 4)
  ws.getCell(r5.number, 1).value = 'ORDEN DE SUMINISTRO (RACIONES PARA TRABAJADORES CON DERECHO A COMEDOR)'
  applyDocStyle(ws.getCell(r5.number, 1), true)
  applyDocStyle(ws.getCell(r5.number, 5), true)
  applyDocStyle(ws.getCell(r5.number, 6))
  ws.getCell(r5.number, 5).alignment = { horizontal: 'right', vertical: 'middle' }
  r5.height = 18

  const r6 = ws.addRow(['FECHA INICIO:', from || '', 'FECHA FIN:', to || '', '', ''])
  ws.mergeCells(r6.number, 5, r6.number, 6)
  ;[1, 2, 3, 4, 5].forEach(c => applyDocStyle(ws.getCell(r6.number, c), c % 2 !== 0))
  ws.getCell(r6.number, 1).alignment = { horizontal: 'right', vertical: 'middle' }
  ws.getCell(r6.number, 3).alignment = { horizontal: 'right', vertical: 'middle' }
  r6.height = 18

  const r7 = ws.addRow(['SERVICIO SOLICITADO', '', '', '', '', ''])
  ws.mergeCells(r7.number, 2, r7.number, 6)
  ws.getCell(r7.number, 2).value = svcNames
  applyDocStyle(ws.getCell(r7.number, 1), true)
  applyDocStyle(ws.getCell(r7.number, 2))
  r7.height = 18

  const r8 = ws.addRow(['TOTAL DE DIETAS', grandQty, 'HORARIO DE ENTREGA:', '', 'HORA DE RECIBIDO:', ''])
  ws.mergeCells(r8.number, 3, r8.number, 4)
  ;[1, 2, 3, 5, 6].forEach(c => applyDocStyle(ws.getCell(r8.number, c), [1, 3, 5].includes(c)))
  ws.getCell(r8.number, 2).alignment = { horizontal: 'center', vertical: 'middle' }
  r8.height = 18

  const r9 = ws.addRow(['SECCIÓN', '', '', '', '', ''])
  ws.mergeCells(r9.number, 2, r9.number, 6)
  applyDocStyle(ws.getCell(r9.number, 1), true)
  applyDocStyle(ws.getCell(r9.number, 2))
  r9.height = 18
  ws.addRow([]).height = 4

  const headers = ['Empresa', 'No. Empleado', 'Empleado', 'Servicio', 'Cantidad', 'Total']
  const headerRow = ws.addRow(headers)
  headerRow.height = 22
  headers.forEach((_, i) => styleHeader(ws.getCell(headerRow.number, i + 1)))

  // Un bloque por empleado; la empresa y el nombre solo en su primer renglón
  const empGroups = {}
  rows.forEach(r => {
    const key = `${r.client_name}||${r.employee_number}`
    if (!empGroups[key]) empGroups[key] = {
      client_name: r.client_name, employee_number: r.employee_number,
      employee_name: r.employee_name, services: [],
    }
    empGroups[key].services.push(r)
  })

  Object.values(empGroups).forEach((emp, empIdx) => {
    const isEven = empIdx % 2 === 0
    const firstDataRow = ws.rowCount + 1

    emp.services.forEach((r, svcIdx) => {
      const row = ws.addRow([
        svcIdx === 0 ? r.client_name : '',
        svcIdx === 0 ? r.employee_number : '',
        svcIdx === 0 ? r.employee_name : '',
        r.service_name, Number(r.cantidad), Number(r.total),
      ])
      row.height = 18
      row.eachCell({ includeEmpty: true }, (cell, col) => {
        styleData(cell, isEven)
        if (col === 5) cell.alignment.horizontal = 'center'
        if (col === 6) { cell.numFmt = '"$"#,##0.00'; cell.alignment.horizontal = 'right' }
      })
    })

    // Subtotal solo si el empleado consumió más de un servicio
    if (emp.services.length > 1) {
      const lastDataRow = ws.rowCount
      const subRow = ws.addRow(['', '', '', '', '', ''])
      const rn = subRow.number
      ws.mergeCells(rn, 1, rn, 4)
      const lbl = ws.getCell(rn, 1)
      lbl.value = `Subtotal — ${emp.employee_name}`
      lbl.font = { bold: true, size: 9, name: 'Arial', color: { argb: NAVY } }
      lbl.alignment = { horizontal: 'right', vertical: 'middle' }
      fill(lbl, 'E8EFF7')
      const qty = ws.getCell(rn, 5)
      qty.value = { formula: `SUM(E${firstDataRow}:E${lastDataRow})` }
      qty.font = { bold: true, size: 9, name: 'Arial' }
      fill(qty, 'E8EFF7')
      qty.alignment = { horizontal: 'center' }
      const tot = ws.getCell(rn, 6)
      tot.value = { formula: `SUM(F${firstDataRow}:F${lastDataRow})` }
      tot.font = { bold: true, size: 9, name: 'Arial', color: { argb: NAVY } }
      fill(tot, 'E8EFF7')
      tot.numFmt = '"$"#,##0.00'
      tot.alignment = { horizontal: 'right' }
      subRow.height = 18
    }
  })

  ws.addRow([]).height = 6
  const totalRow = ws.addRow(['', '', '', '', grandQty, grandTotal])
  const trn = totalRow.number
  ws.mergeCells(trn, 1, trn, 4)
  styleTotal(ws.getCell(trn, 1))
  ws.getCell(trn, 1).value = 'TOTAL GENERAL — CIERRE DE MES'
  styleTotal(ws.getCell(trn, 5))
  ws.getCell(trn, 5).alignment = { horizontal: 'center', vertical: 'middle' }
  styleTotalAmount(ws.getCell(trn, 6))
  totalRow.height = 24

  // ── Resumen financiero ──
  ws.addRow([])
  const grandIva   = grandTotal * IVA_RATE
  const grandFinal = grandTotal + grandIva

  ;[['TOTAL DE RACIONES', grandQty, false],
    ['SUBTOTAL',          grandTotal, true],
    ['IVA (16%)',         grandIva, true],
    ['TOTAL',             grandFinal, true],
  ].forEach(([label, value, isMoney]) => {
    const r = ws.addRow(['', '', '', '', label, value])
    const rn = r.number
    ws.mergeCells(rn, 1, rn, 4)
    const esTotal = label === 'TOTAL'
    const labelCell = ws.getCell(rn, 5)
    labelCell.font = { bold: true, size: 10, name: 'Arial', color: { argb: NAVY } }
    labelCell.alignment = { horizontal: 'right', vertical: 'middle' }
    fill(labelCell, 'E8EFF7')
    labelCell.border = { bottom: { style: 'thin', color: { argb: 'CCCCCC' } } }
    const valCell = ws.getCell(rn, 6)
    valCell.font = { bold: esTotal, size: 10, name: 'Arial', color: { argb: esTotal ? WHITE : NAVY } }
    valCell.alignment = { horizontal: 'right', vertical: 'middle' }
    fill(valCell, esTotal ? NAVY : 'E8EFF7')
    valCell.border = { bottom: { style: 'thin', color: { argb: 'CCCCCC' } } }
    if (isMoney) valCell.numFmt = '"$"#,##0.00'
    r.height = 18
  })

  // ── Firmas ──
  ws.addRow(); ws.addRow()
  const sigLabels = ['SOLICITO:', 'REVISO:', 'REVISO:', 'AUTORIZO:']
  const sigAreas  = ['ÁREA DE NUTRICIÓN', 'COORDINADOR DE RECURSOS HUMANOS',
                     'COORDINADOR DE SERVICIOS GENERALES', 'SUBDIRECTOR ADMINISTRATIVO']
  const sigCols   = [[1, 2], [3, 3], [4, 4], [5, 6]]   // 6 columnas → 2|1|1|2

  const sigLabelRow = ws.addRow([])
  sigLabelRow.height = 18
  sigLabels.forEach((lbl, i) => {
    const [c1, c2] = sigCols[i]
    if (c1 !== c2) ws.mergeCells(sigLabelRow.number, c1, sigLabelRow.number, c2)
    const cell = ws.getCell(sigLabelRow.number, c1)
    cell.value = lbl
    cell.font = { bold: true, size: 9, name: 'Arial', color: { argb: NAVY } }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
  })

  const sigLineRow = ws.addRow([])
  sigLineRow.height = 30
  sigCols.forEach(([c1, c2]) => {
    if (c1 !== c2) ws.mergeCells(sigLineRow.number, c1, sigLineRow.number, c2)
    const cell = ws.getCell(sigLineRow.number, c1)
    cell.alignment = { horizontal: 'center', vertical: 'bottom' }
    cell.border = { bottom: { style: 'medium', color: { argb: NAVY } } }
  })

  const sigAreaRow = ws.addRow([])
  sigAreaRow.height = 24
  sigAreas.forEach((area, i) => {
    const [c1, c2] = sigCols[i]
    if (c1 !== c2) ws.mergeCells(sigAreaRow.number, c1, sigAreaRow.number, c2)
    const cell = ws.getCell(sigAreaRow.number, c1)
    cell.value = area
    cell.font = { bold: true, size: 8, name: 'Arial', color: { argb: NAVY } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
  })

  ws.addRow([])
  const selloRow = ws.addRow([])
  selloRow.height = 30
  ;[[1, 2, 'NOMBRE, FIRMA Y CARGO DE QUIEN RECIBE'],
    [3, 3, 'SELLO DEL PROVEEDOR'],
    [5, 6, 'SELLO JEFATURA DEL ÁREA DE NUTRICIÓN'],
  ].forEach(([c1, c2, txt]) => {
    if (c1 !== c2) ws.mergeCells(selloRow.number, c1, selloRow.number, c2)
    const cell = ws.getCell(selloRow.number, c1)
    cell.value = txt
    cell.font = { size: 8, name: 'Arial', color: { argb: '666666' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }
    cell.border = { top: { style: 'thin', color: { argb: 'CCCCCC' } } }
  })

  ws.columns = [{ width: 18 }, { width: 16 }, { width: 28 },
                { width: 16 }, { width: 12 }, { width: 16 }]

  return { buffer: await wb.xlsx.writeBuffer(), filename: 'cierre_de_mes.xlsx' }
}

module.exports = {
  scopeOf, listHistory, consumo, consumoDetalle, buildDetailReport, buildPayrollReport,
  resolveCompanyName, IVA_RATE,
}
