// ─────────────────────────────────────────────────────────────────────────
// Lectura/escritura de Excel (cargas masivas y plantillas), con `exceljs`.
// Sustituye a `xlsx`, sin mantenimiento y con CVEs. Ver CLAUDE.md → Backlog.
// ⚠️ Paridad con `sheet_to_json(ws, { defval: '' })`: la fila 1 son
// encabezados y una celda vacía vale '' (no undefined) — quien consume esto
// hace String(row['Col']) y compara contra '' o 'SI'.
// ─────────────────────────────────────────────────────────────────────────
const ExcelJS = require('exceljs')

/* Normaliza el valor de una celda de exceljs a algo simple.
   exceljs puede devolver objetos: texto enriquecido, fórmulas, hipervínculos o
   errores. Sin esto, un `String(row['Nombre'])` daría "[object Object]". */
function cellValue(v) {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return v
  if (typeof v === 'object') {
    if ('text' in v) return v.text                                  // hipervínculo
    if ('result' in v) return v.result ?? ''                        // fórmula
    if ('richText' in v) return v.richText.map(t => t.text).join('')// texto enriquecido
    if ('error' in v) return ''                                     // celda #REF! etc.
    return ''
  }
  return v
}

/**
 * Lee la PRIMERA hoja de un buffer .xlsx y devuelve un array de objetos
 * usando la primera fila como encabezados.
 */
/* 🔒 Topes de lectura. multer solo limita los bytes COMPRIMIDOS (10 MB): un .xlsx
   pequeño puede inflarse a cientos de MB, o declarar una fila 1,000,000, y exceljs
   lo cargaba entero en el único proceso de Node (que sirve a todas las empresas).
   Un censo o una plantilla reales caben de sobra: un .xlsx de 20,000 filas pesa
   unos 2 MB y se descomprime a ~15 MB. */
const MAX_DESCOMPRIMIDO = 100 * 1024 * 1024
const MAX_ENTRADAS_ZIP = 200
const MAX_FILAS = 20_000
const httpError = (status, message) => Object.assign(new Error(message), { status })

/* Suma el tamaño DESCOMPRIMIDO que declara el directorio central del zip, sin
   descomprimir nada. Un .xlsx es un zip; lo que no lo es no se parsea. */
function tamanoDescomprimido(buf) {
  const invalido = () => httpError(400, 'El archivo no es un Excel (.xlsx) válido. Si es un .csv o .xls, ábrelo en Excel y guárdalo como «Libro de Excel (.xlsx)».')
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw invalido()
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--)
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw invalido()
  const entradas = buf.readUInt16LE(eocd + 10)
  const offset = buf.readUInt32LE(eocd + 16)
  if (entradas === 0xFFFF || offset === 0xFFFFFFFF) throw invalido()      // zip64: no es de Excel
  if (entradas > MAX_ENTRADAS_ZIP) throw httpError(400, 'El archivo tiene demasiadas partes para ser un Excel válido')
  let pos = offset, total = 0
  for (let i = 0; i < entradas; i++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) throw invalido()
    total += buf.readUInt32LE(pos + 24)
    pos += 46 + buf.readUInt16LE(pos + 28) + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32)
  }
  return total
}

async function readRows(fileBuffer) {
  if (tamanoDescomprimido(fileBuffer) > MAX_DESCOMPRIMIDO)
    throw httpError(400, 'El archivo es demasiado grande al abrirse. Divídelo en partes más pequeñas.')
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(fileBuffer)
  const ws = wb.worksheets[0]
  if (!ws) return []
  if (ws.rowCount > MAX_FILAS)
    throw httpError(400, `La hoja tiene más de ${MAX_FILAS.toLocaleString('es-MX')} filas. Divide el archivo en partes más pequeñas.`)

  // Encabezados de la primera fila. Se conserva la posición de columna porque
  // las filas de datos pueden traer huecos.
  const headers = []
  const first = ws.getRow(1)
  first.eachCell({ includeEmpty: true }, (cell, col) => {
    const h = String(cellValue(cell.value) ?? '').trim()
    if (h) headers[col] = h
  })
  if (!headers.some(Boolean)) return []

  const rows = []
  for (let n = 2; n <= ws.rowCount; n++) {
    const row = ws.getRow(n)
    const obj = {}
    let vacia = true
    for (let col = 1; col < headers.length; col++) {
      const key = headers[col]
      if (!key) continue
      const v = cellValue(row.getCell(col).value)
      obj[key] = v === undefined ? '' : v
      if (v !== '' && v !== null) vacia = false
    }
    if (!vacia) rows.push(obj)   // se saltan las filas totalmente vacías
  }
  return rows
}

/**
 * Genera un .xlsx simple (una hoja, encabezados en negritas) a partir de un
 * array de objetos. `columns` fija el orden y el ancho; si se omite, se toman
 * las llaves del primer objeto.
 */
// `pie`: leyenda final para marcar archivos con datos personales (quién y
// cuándo). Va tras una fila en blanco para que un re-upload no la lea como dato.
async function writeRows({ rows = [], sheetName = 'Hoja1', columns = null, pie = null }) {
  const wb = new ExcelJS.Workbook()
  wb.creator = 'CafeteriaMS'
  const ws = wb.addWorksheet(sheetName)

  const cols = columns || Object.keys(rows[0] || {}).map(k => ({ header: k, key: k, width: 20 }))
  ws.columns = cols.map(c => ({ header: c.header, key: c.key ?? c.header, width: c.width ?? 20 }))
  ws.getRow(1).font = { bold: true }
  rows.forEach(r => ws.addRow(r))

  if (pie) {
    ws.addRow([])
    const r = ws.addRow([pie])
    r.getCell(1).font = { italic: true, size: 9, color: { argb: 'FF888888' } }
  }

  return Buffer.from(await wb.xlsx.writeBuffer())
}

module.exports = { readRows, writeRows, cellValue }
