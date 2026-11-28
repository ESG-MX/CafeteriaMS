// ─────────────────────────────────────────────────────────────────────────
// EL EXCEL del Reporte Detallado de UN día. Ver CLAUDE.md → Placa mensual.
//
// Una sola hoja, «Solicitud del día»: la estructura de la hoja física — concepto (dieta) × servicio (Desayuno,
// Comida, Cena) × piso, con subtotal por piso y GRAN TOTAL.
// Los totales son FÓRMULAS vivas (con su valor guardado para los visores que no recalculan): quien lo recibe
// puede auditar la suma en el propio archivo.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')
const { SERVICIOS, ETIQUETA_SERVICIO, totalesDeBloque } = require('./placaDetallado')

// Los colores del formato de la placa del cliente (Hospital simple)
const VERDE = 'FF1A6053', VINO = 'FF6B1B34', GRIS = 'FFD9D9D9', GRIS_CLARO = 'FFF2F2F2', BLANCO = 'FFFFFFFF'
const FUENTE = 'Arial'
const SIN_CERO = '#,##0;-#,##0;;@'          // el cero se deja en blanco, como la hoja escrita a mano
const CON_CERO = '#,##0'

const FIN = { style: 'thin', color: { argb: 'FFBBBBBB' } }
const BORDES = { top: FIN, left: FIN, bottom: FIN, right: FIN }

function letra(n) {                        // 1 → A, 27 → AA
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const NOMBRE_DIA = new Intl.DateTimeFormat('es-MX', { weekday: 'long', timeZone: 'UTC' })
const NOMBRE_MES = new Intl.DateTimeFormat('es-MX', { month: 'long', timeZone: 'UTC' })
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1)
function tituloDia(dia) {                   // 'Martes 25 de agosto de 2026'
  const d = new Date(`${dia}T00:00:00Z`)
  return `${cap(NOMBRE_DIA.format(d))} ${d.getUTCDate()} de ${NOMBRE_MES.format(d)} de ${d.getUTCFullYear()}`
}

function estilo(cell, { fondo, color = 'FF000000', negrita = false, tam = 10, alinea = 'center', fmt, bordes = true, envuelve = false } = {}) {
  cell.font = { name: FUENTE, size: tam, bold: negrita, color: { argb: color } }
  cell.alignment = { horizontal: alinea, vertical: 'middle', wrapText: envuelve }
  if (fondo) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fondo } }
  if (bordes) cell.border = BORDES
  if (fmt) cell.numFmt = fmt
}
const formula = (f, resultado) => ({ formula: f, result: resultado })

/* Un bloque (un día o el mes) con la estructura de la hoja física. Devuelve la fila siguiente a su final. */
function escribirBloque(ws, fila0, titulo, bloque, estructura) {
  const P = estructura.pisos.length
  const t = totalesDeBloque(bloque, estructura)
  const colServicio = (i) => 2 + i * (P + 1)                  // primera columna de piso del servicio i
  const colTotalServicio = (i) => colServicio(i) + P
  const colTotalDia = 2 + SERVICIOS.length * (P + 1)
  let r = fila0

  // Título del bloque
  ws.mergeCells(r, 1, r, colTotalDia)
  ws.getCell(r, 1).value = titulo
  estilo(ws.getCell(r, 1), { fondo: VERDE, color: BLANCO, negrita: true, tam: 12, alinea: 'left' })
  ws.getRow(r).height = 22
  r += 1

  // Encabezado: servicio, y debajo los pisos
  ws.mergeCells(r, 1, r + 1, 1); ws.getCell(r, 1).value = 'CONCEPTO'
  estilo(ws.getCell(r, 1), { fondo: VERDE, color: BLANCO, negrita: true, alinea: 'left' })
  ws.getCell(r + 1, 1).border = BORDES
  SERVICIOS.forEach((m, i) => {
    ws.mergeCells(r, colServicio(i), r, colTotalServicio(i))
    ws.getCell(r, colServicio(i)).value = ETIQUETA_SERVICIO[m]
    for (let c = colServicio(i); c <= colTotalServicio(i); c++) estilo(ws.getCell(r, c), { fondo: VERDE, color: BLANCO, negrita: true })
    estructura.pisos.forEach((p, k) => {
      ws.getCell(r + 1, colServicio(i) + k).value = p.etiqueta
      estilo(ws.getCell(r + 1, colServicio(i) + k), { fondo: VERDE, color: BLANCO, negrita: true, tam: 9 })
    })
    ws.getCell(r + 1, colTotalServicio(i)).value = 'Total'
    estilo(ws.getCell(r + 1, colTotalServicio(i)), { fondo: VERDE, color: BLANCO, negrita: true, tam: 9 })
  })
  ws.mergeCells(r, colTotalDia, r + 1, colTotalDia); ws.getCell(r, colTotalDia).value = 'TOTAL DÍA'
  estilo(ws.getCell(r, colTotalDia), { fondo: VERDE, color: BLANCO, negrita: true })
  ws.getCell(r + 1, colTotalDia).border = BORDES
  r += 2

  // Una fila por dieta
  const primeraDieta = r
  estructura.dietas.forEach((dieta, idx) => {
    ws.getCell(r, 1).value = dieta
    estilo(ws.getCell(r, 1), { alinea: 'left', fondo: idx % 2 ? GRIS_CLARO : undefined })
    SERVICIOS.forEach((m, i) => {
      estructura.pisos.forEach((p, k) => {
        const n = bloque.celdas[dieta]?.[m]?.[p.clave] || 0
        ws.getCell(r, colServicio(i) + k).value = n || null
        estilo(ws.getCell(r, colServicio(i) + k), { fmt: SIN_CERO, fondo: idx % 2 ? GRIS_CLARO : undefined })
      })
      const tot = ws.getCell(r, colTotalServicio(i))
      tot.value = P ? formula(`SUM(${letra(colServicio(i))}${r}:${letra(colServicio(i) + P - 1)}${r})`, t.porDieta[dieta][m]) : 0
      estilo(tot, { fmt: SIN_CERO, negrita: true, fondo: GRIS })
    })
    const totDia = ws.getCell(r, colTotalDia)
    totDia.value = formula(SERVICIOS.map((_, i) => `${letra(colTotalServicio(i))}${r}`).join('+'),
      SERVICIOS.reduce((s, m) => s + t.porDieta[dieta][m], 0))
    estilo(totDia, { fmt: SIN_CERO, negrita: true, fondo: GRIS })
    r += 1
  })
  const ultimaDieta = r - 1

  // Subtotal por piso
  const filaSubtotal = r
  ws.getCell(r, 1).value = 'DIETAS POR PISO'
  estilo(ws.getCell(r, 1), { alinea: 'left', negrita: true, fondo: GRIS })
  SERVICIOS.forEach((m, i) => {
    for (let k = 0; k <= P; k++) {
      const c = colServicio(i) + k, esTotal = k === P
      const valor = esTotal ? t.totalServicio[m] - estructura.filasSinPiso.reduce((s, f) => s + t.sinPiso[f.clave][m], 0) : t.porPiso[m][estructura.pisos[k].clave]
      ws.getCell(r, c).value = estructura.dietas.length
        ? formula(`SUM(${letra(c)}${primeraDieta}:${letra(c)}${ultimaDieta})`, valor) : 0
      estilo(ws.getCell(r, c), { fmt: SIN_CERO, negrita: true, fondo: GRIS })
    }
  })
  const subDia = ws.getCell(r, colTotalDia)
  const valorSubDia = SERVICIOS.reduce((s, m) => s + t.totalServicio[m] - estructura.filasSinPiso.reduce((a, f) => a + t.sinPiso[f.clave][m], 0), 0)
  subDia.value = formula(SERVICIOS.map((_, i) => `${letra(colTotalServicio(i))}${r}`).join('+'), valorSubDia)
  estilo(subDia, { fmt: SIN_CERO, negrita: true, fondo: GRIS })
  r += 1

  // Informativo: de las charolas de arriba, cuántas vienen de un VALE de pacientes. Ya están sumadas en las filas de
  // dieta, así que esta fila NO entra en ningún total (el GRAN TOTAL no la nombra).
  if (estructura.hayVales) {
    ws.getCell(r, 1).value = '   Vales de pacientes (ya incluidos en el total)'
    estilo(ws.getCell(r, 1), { alinea: 'left', tam: 9, color: 'FF595959' })
    ws.getCell(r, 1).font = { ...ws.getCell(r, 1).font, italic: true }
    SERVICIOS.forEach((m, i) => {
      estructura.pisos.forEach((p, k) => {
        ws.getCell(r, colServicio(i) + k).value = t.valesPiso[m][p.clave] || null
        estilo(ws.getCell(r, colServicio(i) + k), { fmt: SIN_CERO, tam: 9, color: 'FF595959' })
      })
      ws.getCell(r, colTotalServicio(i)).value = t.totalVales[m] || null
      estilo(ws.getCell(r, colTotalServicio(i)), { fmt: SIN_CERO, tam: 9, color: 'FF595959' })
    })
    const totVales = SERVICIOS.reduce((s, m) => s + t.totalVales[m], 0)
    ws.getCell(r, colTotalDia).value = totVales || null
    estilo(ws.getCell(r, colTotalDia), { fmt: SIN_CERO, tam: 9, color: 'FF595959' })
    for (const c of [1, ...Array.from({ length: colTotalDia - 1 }, (_, k) => k + 2)]) ws.getCell(r, c).font = { ...ws.getCell(r, c).font, italic: true }
    r += 1
  }

  // Lo que NO tiene piso (foráneos, comedor, Hermanos…): su cifra va en el total de cada servicio
  const filasSinPiso = []
  for (const f of estructura.filasSinPiso) {
    ws.getCell(r, 1).value = f.etiqueta
    estilo(ws.getCell(r, 1), { alinea: 'left' })
    SERVICIOS.forEach((m, i) => {
      for (let k = 0; k <= P; k++) estilo(ws.getCell(r, colServicio(i) + k), { fmt: SIN_CERO })
      ws.getCell(r, colTotalServicio(i)).value = t.sinPiso[f.clave][m] || null
    })
    const c = ws.getCell(r, colTotalDia)
    c.value = formula(SERVICIOS.map((_, i) => `${letra(colTotalServicio(i))}${r}`).join('+'), SERVICIOS.reduce((s, m) => s + t.sinPiso[f.clave][m], 0))
    estilo(c, { fmt: SIN_CERO, negrita: true, fondo: GRIS })
    filasSinPiso.push(r)
    r += 1
  }

  // Colaciones y comedor de servicio no reconocido: no tienen servicio, solo cuentan en el total del día
  const filasSoloDia = []
  const soloDia = (etiqueta, valor) => {
    ws.getCell(r, 1).value = etiqueta
    estilo(ws.getCell(r, 1), { alinea: 'left' })
    SERVICIOS.forEach((_, i) => { for (let k = 0; k <= P; k++) estilo(ws.getCell(r, colServicio(i) + k), {}) })
    ws.getCell(r, colTotalDia).value = valor || null
    estilo(ws.getCell(r, colTotalDia), { fmt: SIN_CERO, negrita: true, fondo: GRIS })
    filasSoloDia.push(r)
    r += 1
  }
  for (const f of estructura.filasColacion) soloDia(f.etiqueta, t.colac[f.clave])
  if (estructura.hayOtrosComedor) soloDia('Comedor — otros servicios', t.otrosComedor)

  // GRAN TOTAL
  ws.getCell(r, 1).value = 'GRAN TOTAL'
  estilo(ws.getCell(r, 1), { alinea: 'left', negrita: true, color: BLANCO, fondo: VINO })
  SERVICIOS.forEach((m, i) => {
    for (let k = 0; k < P; k++) {
      const c = colServicio(i) + k
      ws.getCell(r, c).value = formula(`${letra(c)}${filaSubtotal}`, t.porPiso[m][estructura.pisos[k].clave])
      estilo(ws.getCell(r, c), { fmt: CON_CERO, negrita: true, color: BLANCO, fondo: VINO })
    }
    const c = colTotalServicio(i)
    ws.getCell(r, c).value = formula(`SUM(${[`${letra(c)}${filaSubtotal}`, ...filasSinPiso.map(f => `${letra(c)}${f}`)].join(',')})`, t.totalServicio[m])
    estilo(ws.getCell(r, c), { fmt: CON_CERO, negrita: true, color: BLANCO, fondo: VINO })
  })
  const gt = ws.getCell(r, colTotalDia)
  gt.value = formula(`SUM(${[...SERVICIOS.map((_, i) => `${letra(colTotalServicio(i))}${r}`), ...filasSoloDia.map(f => `${letra(colTotalDia)}${f}`)].join(',')})`, t.totalDia)
  estilo(gt, { fmt: CON_CERO, negrita: true, color: BLANCO, fondo: VINO })
  ws.getRow(r).height = 20
  return { siguiente: r + 2, ultima: r, totalDia: t.totalDia }
}

function anchos(ws, estructura) {
  const P = estructura.pisos.length
  ws.getColumn(1).width = 44
  for (let i = 0; i < SERVICIOS.length; i++) {
    for (let k = 0; k < P; k++) ws.getColumn(2 + i * (P + 1) + k).width = 6.5
    ws.getColumn(2 + i * (P + 1) + P).width = 9
  }
  ws.getColumn(2 + SERVICIOS.length * (P + 1)).width = 11
}

function horizontal(ws) {
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
}

/* El libro de UN día (una sola hoja). El cuadre contra el Reporte Mensual NO va en el archivo: lo hace el servicio. */
async function construirLibro({ unidad, fecha, estructura }) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const P = estructura.pisos.length
  const colTotalDia = 2 + SERVICIOS.length * (P + 1)

  // ── Hoja 1: la solicitud del día ──
  const hoja = wb.addWorksheet('Solicitud del día')
  anchos(hoja, estructura); horizontal(hoja)
  hoja.mergeCells(1, 1, 1, colTotalDia)
  hoja.getCell(1, 1).value = String(unidad).toUpperCase()
  estilo(hoja.getCell(1, 1), { negrita: true, tam: 14, alinea: 'left', bordes: false })
  hoja.mergeCells(2, 1, 2, colTotalDia)
  hoja.getCell(2, 1).value = `REPORTE DETALLADO · ${tituloDia(fecha).toUpperCase()}`
  estilo(hoja.getCell(2, 1), { negrita: true, tam: 11, alinea: 'left', bordes: false })
  const { totalDia } = escribirBloque(hoja, 4, `REQUERIMIENTO PARA EL DÍA: ${tituloDia(fecha)}`, estructura.dias[0], estructura)

  return { buffer: await wb.xlsx.writeBuffer(), totalDia }
}

module.exports = { construirLibro, tituloDia, letra }
