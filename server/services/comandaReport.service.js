// ─────────────────────────────────────────────────────────────────────────
// SERVICIO de reporte de comandas — arma el Excel (vista). No conoce req/res.
// Devuelve { buffer, filename } listo para que el route lo envíe.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')
const repo = require('../repositories/comandas.repo')
const { encabezado, pie, proteger, NAVY, ORANGE, WHITE, GRAY1, GRAY2 } = require('../lib/excelBrand')
const { toYmd } = require('../lib/dates')
const { nuevoFolio, huellaDe } = require('../lib/folio')

const MEALS_ORDER = ['desayuno', 'comida', 'cena']
const MEALS_LABEL = {
  desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena',
  colacion_matutina: 'Colación matutina', colacion_vespertina: 'Colación vespertina',
}

/* Identidad visual del entregable de esa unidad. Sin cliente (reporte de todas
   las empresas) se usa la del operador. Ver lib/excelBrand.js. */
async function resolveBrand(clientId) {
  if (!clientId) return 'operador'
  try {
    const c = await repo.getClientBrand(clientId)
    return c?.report_brand || 'operador'
  } catch {
    // La marca es cosmética: si no se puede leer, el reporte sale con la de
    // el operador. Tumbar un entregable por el logo sería peor que el logo.
    return 'operador'
  }
}

// Resuelve la empresa según el rol (super_admin puede pedir cualquiera o todas)
function resolveClientId({ role, userClientId, clientIdParam }) {
  return role === 'super_admin'
    ? (clientIdParam ? Number(clientIdParam) : null)
    : userClientId
}

// Builder del reporte "hospital" (totales por servicio + resumen por dieta).
async function buildHospitalReport({ role, userClientId, clientIdParam, from, to, usuario, folio }) {
  const clientId = resolveClientId({ role, userClientId, clientIdParam })
  const rows = await repo.reportRows({ clientId, from, to })

  const sh = (cell, bg, bold = false, color = NAVY, sz = 9) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
    cell.font = { bold, color: { argb: color }, size: sz, name: 'Arial' }
    cell.alignment = { vertical: 'middle', wrapText: false }
  }

  // Nombre de empresa
  const brand = await resolveBrand(clientId)
  let companyName = 'Todas'
  if (clientId) {
    companyName = rows[0]?.client_name
    if (!companyName) {
      const c = await repo.getClientName(clientId)
      companyName = c?.name || '—'
    }
  }

  // ── Totales por servicio ──
  /* 🚨 Los tres tiempos con ventana SIEMPRE aparecen (aunque vayan en cero),
     y detrás cualquier otro presente. Antes el objeto se inicializaba con solo
     esos tres y el `if (byMeal[r.meal] !== undefined)` DESCARTABA en silencio
     lo demás: las colaciones no salían en el cierre ni sumaban al total.
     Y se cuenta por `bulk_qty`: una colación son N raciones, no una comanda. */
  const byMeal = { desayuno: 0, comida: 0, cena: 0 }
  rows.forEach(r => {
    byMeal[r.meal] = (byMeal[r.meal] || 0) + (Number(r.bulk_qty) || 1)
  })
  const mealsPresentes = [
    ...MEALS_ORDER,
    ...Object.keys(byMeal).filter(m => !MEALS_ORDER.includes(m)).sort(),
  ]
  const grandTotal = Object.values(byMeal).reduce((s, n) => s + n, 0)

  // ── Resumen por dieta × servicio ──
  const dietMap = {}
  rows.forEach(r => {
    const d = r.diet_name || '(sin dieta)'
    if (!dietMap[d]) dietMap[d] = { desayuno: 0, comida: 0, cena: 0 }
    if (dietMap[d][r.meal] !== undefined) dietMap[d][r.meal]++
  })
  const dietRows = Object.entries(dietMap).sort((a, b) => a[0].localeCompare(b[0]))

  // ── Construir Excel ──
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Reporte Hospital')
  const COLS = 6

  encabezado(ws, {
    cols: COLS, cliente: companyName, from, to, brand,
    titulo: 'Cierre de comandas — hospital',
  })

  // ══ SECCIÓN 1 — TOTALES POR TIPO DE SERVICIO ══
  const s1Title = ws.addRow(['TOTAL POR TIPO DE SERVICIO'])
  ws.mergeCells(s1Title.number, 1, s1Title.number, COLS)
  sh(ws.getCell(s1Title.number, 1), NAVY, true, ORANGE, 10)
  ws.getCell(s1Title.number, 1).alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
  s1Title.height = 20

  const s1h = ws.addRow(['', 'Tipo de Servicio', '', 'Cantidad', '% del Total', ''])
  s1h.height = 18
  ws.mergeCells(s1h.number,1,s1h.number,1)
  ws.mergeCells(s1h.number,2,s1h.number,3)
  ws.mergeCells(s1h.number,5,s1h.number,6)
  ;[2,4,5].forEach(c => {
    const cell = ws.getCell(s1h.number, c)
    sh(cell, NAVY, true, WHITE, 9)
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = { bottom: { style: 'medium', color: { argb: ORANGE } } }
  })

  mealsPresentes.forEach((meal, idx) => {
    const qty = byMeal[meal] || 0
    const pct = grandTotal > 0 ? ((qty / grandTotal) * 100).toFixed(1) + '%' : '0%'
    const r = ws.addRow(['', MEALS_LABEL[meal] || meal, '', qty, pct, ''])
    r.height = 18
    ws.mergeCells(r.number,1,r.number,1)
    ws.mergeCells(r.number,2,r.number,3)
    ws.mergeCells(r.number,5,r.number,6)
    const bg = idx % 2 === 0 ? GRAY1 : GRAY2
    sh(ws.getCell(r.number,2), bg); ws.getCell(r.number,2).alignment = { horizontal: 'left', vertical: 'middle', indent: 2 }
    sh(ws.getCell(r.number,4), bg); ws.getCell(r.number,4).alignment = { horizontal: 'center', vertical: 'middle' }
    sh(ws.getCell(r.number,5), bg); ws.getCell(r.number,5).alignment = { horizontal: 'center', vertical: 'middle' }
  })

  const s1tot = ws.addRow(['', 'TOTAL', '', grandTotal, '100%', ''])
  s1tot.height = 20
  ws.mergeCells(s1tot.number,1,s1tot.number,1)
  ws.mergeCells(s1tot.number,2,s1tot.number,3)
  ws.mergeCells(s1tot.number,5,s1tot.number,6)
  ;[2,4,5].forEach(c => {
    sh(ws.getCell(s1tot.number,c), NAVY, true, WHITE, 10)
    ws.getCell(s1tot.number,c).alignment = { horizontal: 'center', vertical: 'middle' }
  })
  ws.getCell(s1tot.number,2).alignment = { horizontal: 'left', vertical: 'middle', indent: 2 }

  ws.addRow([]).height = 10

  // ══ SECCIÓN 2 — RESUMEN POR DIETA ══
  const s2Title = ws.addRow(['RESUMEN POR DIETA'])
  ws.mergeCells(s2Title.number, 1, s2Title.number, COLS)
  sh(ws.getCell(s2Title.number, 1), NAVY, true, ORANGE, 10)
  ws.getCell(s2Title.number, 1).alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
  s2Title.height = 20

  const s2h = ws.addRow(['Dieta', '', 'Desayuno', 'Comida', 'Cena', 'Total'])
  s2h.height = 18
  ws.mergeCells(s2h.number,1,s2h.number,2)
  ;[1,3,4,5,6].forEach(c => {
    const cell = ws.getCell(s2h.number, c)
    sh(cell, NAVY, true, WHITE, 9)
    cell.alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' }
    cell.border = { bottom: { style: 'medium', color: { argb: ORANGE } } }
  })

  const colTotals = { desayuno: 0, comida: 0, cena: 0, total: 0 }
  dietRows.forEach(([dietName, counts], idx) => {
    const tot = counts.desayuno + counts.comida + counts.cena
    colTotals.desayuno += counts.desayuno
    colTotals.comida   += counts.comida
    colTotals.cena     += counts.cena
    colTotals.total    += tot
    const bg = idx % 2 === 0 ? GRAY1 : GRAY2
    const r = ws.addRow([dietName, '', counts.desayuno, counts.comida, counts.cena, tot])
    r.height = 18
    ws.mergeCells(r.number,1,r.number,2)
    ;[1,3,4,5,6].forEach(c => {
      sh(ws.getCell(r.number,c), bg)
      ws.getCell(r.number,c).alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' }
      if (c === 1) ws.getCell(r.number,c).alignment.indent = 1
    })
  })

  const s2tot = ws.addRow(['TOTAL', '', colTotals.desayuno, colTotals.comida, colTotals.cena, colTotals.total])
  s2tot.height = 22
  ws.mergeCells(s2tot.number,1,s2tot.number,2)
  ;[1,3,4,5,6].forEach(c => {
    sh(ws.getCell(s2tot.number,c), NAVY, true, WHITE, 10)
    ws.getCell(s2tot.number,c).alignment = { horizontal: c === 1 ? 'left' : 'center', vertical: 'middle' }
    if (c === 1) ws.getCell(s2tot.number,c).alignment.indent = 1
  })

  ws.columns = [{ width: 28 }, { width: 4 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 14 }]

  pie(ws, { cols: COLS, usuario, folio, brand })
  await proteger(ws)

  const buffer = await wb.xlsx.writeBuffer()
  return { buffer, filename: 'reporte_hospital.xlsx' }
}

// "fruta,proteina" (+ charola) → "Fruta, Proteína, Charola"
const fmtDoble = (portion, tray) => {
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1)
  const list = String(portion || '').split(',').map(x => x.trim()).filter(Boolean)
    .map(x => cap(x === 'proteina' ? 'proteína' : x))
  if (tray === 1 || tray === true || tray === '1') list.push('Charola')
  return list.join(', ')
}

/* Rótulo de la columna de ubicación del Detallado. Lo decide el FORMATO de la
   unidad: simple → "Piso" (se captura un piso), detallado → "Cama" (Demo Company C no
   cambia). Sin unidad (super_admin pidiendo todas) hay filas de los dos formatos,
   así que lleva los dos nombres. Ver CLAUDE.md → Captura por piso. */
const encabezadoUbicacion = (clientId, modo) =>
  !clientId ? 'Cama / Piso' : (modo === 'detailed' ? 'Cama' : 'Piso')

/* Anchos del Detallado. 🔑 El piso es TEXTO LIBRE de hasta 50 caracteres («Cuarto Piso -
   Traumatología») y la columna estaba hecha para un número de cama (8): salía cortado y
   el cliente tuvo que ensancharla a mano en el Excel (14-oct). Demo Company C (formato
   detallado) no cambia: su columna de cama va vacía y sigue como estaba. */
const ANCHOS_DETALLADO = [11, 10, 8, 26, 20, 18, 13, 18, 30, 14]
const anchosDetallado = (modo, clientId) => {
  if (clientId && modo === 'detailed') return ANCHOS_DETALLADO
  const a = [...ANCHOS_DETALLADO]
  a[2] = 28    // Piso
  a[9] = 20    // Capturó: «Comandas_Regional» (17 caracteres) se cortaba en 14
  return a
}

/* Alto de una fila según lo que se parte en líneas: con un alto fijo de 16, lo que ocupa dos
   o más líneas (un piso largo, un comentario de 200 caracteres) salía cortado. Aproxima los
   caracteres que caben por columna (Arial 9 pt ≈ 1.1 por unidad de ancho). */
const LINEA_PT = 12
const ALTO_MINIMO_FILA = 16
const altoDeFila = (valores, anchos) => {
  const lineas = valores.reduce((maximo, v, i) => {
    const caben = Math.max(1, Math.floor((anchos[i] || 10) * 1.1))
    const n = String(v ?? '').split('\n')
      .reduce((s, t) => s + Math.max(1, Math.ceil(t.length / caben)), 0)
    return Math.max(maximo, n)
  }, 1)
  return Math.max(ALTO_MINIMO_FILA, lineas * LINEA_PT + 4)
}

/* Quién/qué es la fila en la columna «Paciente»: el paciente, o —si es una fila por CANTIDAD
   (foráneos de un vale, colaciones, Hermanos/Residentes)— «4 Foráneos». Sin esto esas filas salían
   en blanco y no se sabía de qué eran ni cuántas. Mismo texto que Historial y Cocina
   (`cantidadDe`, client/src/utils/formato.js). */
const ocupante = (r) => {
  if (r.patient_name) return r.patient_name
  const n = Number(r.bulk_qty)
  if (!(n > 0)) return ''
  if (r.bulk_concept) return `${n} ${r.bulk_concept}`
  return `${n} ${String(r.meal || '').startsWith('colacion') ? 'colaciones' : 'raciones'}`
}

/* Columna «Folio de vale»: SOLO si alguna fila del rango viene de un vale con folio. Así el
   Excel de Demo Company C —que no tiene vales con folio— sale idéntico al de siempre, y el de una
   unidad de formato simple lo trae al final (no mueve ninguna columna existente). */
const COL_FOLIO = 'Folio de vale'
const ANCHO_FOLIO = 20
const llevaFolio = (rows) => (rows || []).some(r => r.vale_folio)

// Builder "detallado": una fila por comanda (listado línea por línea).
async function buildDetalladoReport({ role, userClientId, clientIdParam, from, to, usuario, folio }) {
  const clientId = resolveClientId({ role, userClientId, clientIdParam })
  const rows = await repo.detailRows({ clientId, from, to })

  const brand = await resolveBrand(clientId)
  let companyName = 'Todas', modo = null
  if (clientId) {
    const c = await repo.getClientName(clientId)
    companyName = c?.name || '—'
    modo = c?.comanda_mode
  }

  const sh = (cell, bg, bold = false, color = NAVY, sz = 9, align = 'left') => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
    cell.font = { bold, color: { argb: color }, size: sz, name: 'Arial' }
    cell.alignment = { vertical: 'middle', horizontal: align, wrapText: true }
  }

  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Detallado')
  const conFolio = llevaFolio(rows)
  const HEADERS = ['Fecha', 'Horario', encabezadoUbicacion(clientId, modo), 'Paciente', 'Área', 'Dieta', 'Consistencia', 'Doble charola', 'Observaciones', 'Capturó', ...(conFolio ? [COL_FOLIO] : [])]
  const COLS = HEADERS.length

  encabezado(ws, {
    cols: COLS, cliente: companyName, from, to, brand,
    titulo: `Reporte detallado de comandas — ${rows.length} comanda(s)`,
  })

  const hr = ws.addRow(HEADERS); hr.height = 20
  HEADERS.forEach((_, i) => sh(ws.getCell(hr.number, i + 1), NAVY, true, WHITE, 9, 'center'))

  const anchos = [...anchosDetallado(modo, clientId), ...(conFolio ? [ANCHO_FOLIO] : [])]
  rows.forEach((r, idx) => {
    const valores = [
      toYmd(r.service_date),
      MEALS_LABEL[r.meal] || r.meal,
      r.bed_number || '', ocupante(r), r.department || '',
      r.diet_name || '', r.consistency || '', fmtDoble(r.double_portion, r.double_tray),
      r.comments || '', r.created_by_name || '',
      ...(conFolio ? [r.vale_folio || ''] : []),
    ]
    const row = ws.addRow(valores)
    row.height = altoDeFila(valores, anchos)
    HEADERS.forEach((_, i) => sh(ws.getCell(row.number, i + 1), idx % 2 ? WHITE : GRAY1))
  })

  ws.columns = anchos.map(width => ({ width }))

  pie(ws, { cols: COLS, usuario, folio, brand })
  await proteger(ws)

  const buffer = await wb.xlsx.writeBuffer()
  return { buffer, filename: 'reporte_detallado.xlsx' }
}

// ── Facturación (estilo Excel mensual de Demo Company C) ─────────────────────────
// Agrupa por el SERVICIO de cada comanda (precio congelado en la comanda,
// asignado/editable desde Cocina). Las comandas sin servicio salen en un
// grupo "Sin servicio asignar" para que se note que faltan por clasificar.
const SIN_SERVICIO = 'Sin servicio asignar'


// Lista de fechas (YYYY-MM-DD) del período: from..to si vienen, si no las presentes
function billingDays(from, to, rows) {
  const ymd = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
  if (/^\d{4}-\d{2}-\d{2}$/.test(from || '') && /^\d{4}-\d{2}-\d{2}$/.test(to || '')) {
    const out = []; let d = new Date(from + 'T00:00:00Z'); const end = new Date(to + 'T00:00:00Z')
    while (d <= end && out.length < 40) { out.push(ymd(d)); d = new Date(d.getTime() + 86400000) }
    return out
  }
  return [...new Set(rows.map(r => toYmd(r.service_date)))].sort()
}

async function buildFacturacionReport({ role, userClientId, clientIdParam, from, to, usuario, folio }) {
  const clientId = resolveClientId({ role, userClientId, clientIdParam })
  const rows = await repo.billingRows({ clientId, from, to })
  const brand = await resolveBrand(clientId)
  let companyName = '—'; if (clientId) { const c = await repo.getClientName(clientId); companyName = c?.name || '—' }

  const days = billingDays(from, to, rows)
  // agg[servicio][meal][ymd] = conteo ; priceOf[servicio] = precio congelado
  const agg = {}, priceOf = {}
  for (const r of rows) {
    const svc = r.service_name || SIN_SERVICIO
    priceOf[svc] = r.service_name ? (Number(r.service_price) || 0) : 0
    const ymd = toYmd(r.service_date)
    // `qty` es lo que hace que la DOBLE CHAROLA cobre dos veces el mismo
    // servicio: la fila cuenta por su cantidad, no de a uno.
    const qty = Math.max(1, Number(r.qty) || 1)
    if (!agg[svc]) agg[svc] = {}
    if (!agg[svc][r.meal]) agg[svc][r.meal] = {}
    agg[svc][r.meal][ymd] = (agg[svc][r.meal][ymd] || 0) + qty
  }
  const services = Object.keys(agg).sort()

  const sh = (cell, bg, bold = false, color = NAVY, sz = 8, align = 'center') => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } }
    cell.font = { bold, color: { argb: color }, size: sz, name: 'Arial' }
    cell.alignment = { vertical: 'middle', horizontal: align }
  }
  const wb = new ExcelJS.Workbook(); wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet('Facturación')
  const COLS = 1 + days.length + 3   // Descripción + días + Total + Costo Unit + Subtotal
  const lastCol = COLS

  encabezado(ws, {
    cols: COLS, cliente: companyName, from, to, brand,
    titulo: 'Reporte de dietas otorgadas (facturación)',
  })

  // Encabezado de columnas: DESCRIPCIÓN | días (número) | TOTAL | COSTO UNIT. | SUBTOTAL
  const head = ['DESCRIPCIÓN DE LA DIETA', ...days.map(d => +d.slice(8, 10)), 'TOTAL', 'COSTO UNIT.', 'SUBTOTAL']
  const hr = ws.addRow(head); hr.height = 18
  head.forEach((_, i) => sh(ws.getCell(hr.number, i + 1), NAVY, true, WHITE, 8, i === 0 ? 'left' : 'center'))

  let granTotal = 0
  const money = c => { c.numFmt = '"$"#,##0.00' }
  for (const svc of services) {
    const price = priceOf[svc] || 0
    const sHdr = ws.addRow([svc]); ws.mergeCells(sHdr.number, 1, sHdr.number, COLS)
    sh(ws.getCell(sHdr.number, 1), NAVY, true, ORANGE, 9, 'left'); sHdr.height = 16
    const svcDayTotals = {}
    let svcCount = 0
    /* 🚨 Los tres tiempos con ventana SIEMPRE salen (el formato del cliente
       tiene su renglón aunque vaya en cero), y detrás cualquier otro que haya
       aparecido — hoy las colaciones. Antes la lista estaba CABLEADA aquí: un
       tiempo de comida nuevo se agregaba bien y el reporte lo tiraba en
       silencio, o sea que se dejaba de facturar sin que nadie lo notara. */
    const extras = Object.keys(agg[svc]).filter(m => !MEALS_ORDER.includes(m)).sort()
    for (const mealKey of [...MEALS_ORDER, ...extras]) {
      const mealLbl = MEALS_LABEL[mealKey] || mealKey
      const perDay = agg[svc][mealKey] || {}
      const cells = days.map(d => perDay[d] || 0)
      const total = cells.reduce((a, b) => a + b, 0)
      svcCount += total
      days.forEach((d, i) => { svcDayTotals[d] = (svcDayTotals[d] || 0) + cells[i] })
      const sub = total * price; granTotal += sub
      const r = ws.addRow([mealLbl, ...cells, total, price, sub]); r.height = 15
      sh(ws.getCell(r.number, 1), GRAY1, false, NAVY, 8, 'left')
      cells.forEach((_, i) => sh(ws.getCell(r.number, 2 + i), WHITE, false, NAVY, 8))
      sh(ws.getCell(r.number, 2 + days.length), GRAY1, true)                 // TOTAL
      const cu = ws.getCell(r.number, 3 + days.length); sh(cu, WHITE); money(cu)   // COSTO UNIT
      const st = ws.getCell(r.number, 4 + days.length); sh(st, GRAY1, true); money(st) // SUBTOTAL
    }
    // Total del servicio
    const tr = ws.addRow(['TOTAL DEL SERVICIO', ...days.map(d => svcDayTotals[d] || 0), svcCount, '', svcCount * price])
    tr.height = 16
    sh(ws.getCell(tr.number, 1), NAVY, true, WHITE, 8, 'left')
    days.forEach((_, i) => sh(ws.getCell(tr.number, 2 + i), NAVY, true, WHITE, 8))
    sh(ws.getCell(tr.number, 2 + days.length), NAVY, true, WHITE)
    sh(ws.getCell(tr.number, 3 + days.length), NAVY, true, WHITE)
    const stt = ws.getCell(tr.number, 4 + days.length); sh(stt, ORANGE, true, WHITE); money(stt)
    ws.addRow([]).height = 4
  }

  // Gran total
  const gr = ws.addRow(['TOTAL A FACTURAR', ...days.map(() => ''), '', '', granTotal]); gr.height = 20
  ws.mergeCells(gr.number, 1, gr.number, 3 + days.length)
  sh(ws.getCell(gr.number, 1), NAVY, true, WHITE, 11, 'right')
  const g = ws.getCell(gr.number, 4 + days.length); sh(g, ORANGE, true, WHITE, 11); money(g)

  const note = ws.addRow(['Nota: el servicio se asigna/edita en Cocina. Las comandas sin servicio aparecen como "Sin servicio asignar".'])
  ws.mergeCells(note.number, 1, note.number, COLS)
  ws.getCell(note.number, 1).font = { italic: true, size: 8, color: { argb: '888888' } }

  ws.getColumn(1).width = 22
  for (let i = 2; i <= 1 + days.length; i++) ws.getColumn(i).width = 4
  ws.getColumn(2 + days.length).width = 8
  ws.getColumn(3 + days.length).width = 11
  ws.getColumn(4 + days.length).width = 13

  pie(ws, { cols: COLS, usuario, folio, brand })
  await proteger(ws)

  const buffer = await wb.xlsx.writeBuffer()
  return { buffer, filename: 'reporte_facturacion.xlsx' }
}

// ── Registro de builders de reporte (estrategias) ──────────────────────────
// Agregar un formato de reporte nuevo = agregar una entrada aquí. A futuro se
// puede elegir por cliente (ej. clients.report_template) igual que el ticket.
const REPORT_BUILDERS = {
  hospital: buildHospitalReport, detallado: buildDetalladoReport, facturacion: buildFacturacionReport,
}

/* Fachada: elige el builder por `template` (default 'hospital') y lo ejecuta.
   El FOLIO se genera antes —va impreso en el pie— y la HUELLA después, sobre
   el archivo ya terminado. Las dos se registran en la bitácora: el archivo
   dice de dónde salió, y la huella permite demostrar si fue alterado. */
async function buildReport({ template = 'hospital', ...params }) {
  const build = REPORT_BUILDERS[template] || REPORT_BUILDERS.hospital
  const folio = nuevoFolio()
  const r = await build({ ...params, folio })
  return { ...r, folio, huella: huellaDe(r.buffer) }
}

module.exports = { buildReport, REPORT_BUILDERS, anchosDetallado, altoDeFila, llevaFolio, ocupante }
