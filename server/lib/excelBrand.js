// ─────────────────────────────────────────────────────────────────────────
// Identidad visual de los Excel. REGISTRO por cliente, no condicionales:
// cada unidad apunta a una marca con su logo y su paleta.
// Ver CLAUDE.md → Identidad de los Excel.
// ─────────────────────────────────────────────────────────────────────────
const fs   = require('fs')
const path = require('path')

const RAZON_SOCIAL = 'CAFETERIA MS DEMO S.A. DE C.V.'
const WHITE = 'FFFFFF'

/* Alto de la fila del logo (PUNTOS) y del logo (PÍXELES): unidades distintas
   porque así las usa exceljs. Todo se convierte a EMU para colocarlo. */
/* ⚠️ La fila es bastante más alta que el logo A PROPÓSITO: con poco margen, el
   logo se ve encimado en la línea de acento que separa el bloque blanco de la
   barra de color. `anclaLogo.test` exige un mínimo. */
const ALTO_FILA_1 = 58
const ALTO_LOGO   = 34
const EMU_POR_PT  = 12700
const EMU_POR_PX  = 9525
const MARGEN_PX   = 8       // aire a la izquierda del logo

/* 🚨 Anclaje en EMU NATIVOS, no en fracción de celda.
   exceljs escala la fila como `alto × 10000` (anchor.js → rowHeight) pero el
   archivo se escribe en EMU, donde un punto son 12700: una fracción se
   interpreta contra una escala 1.27× menor y el logo queda desplazado hacia
   arriba. Pasando nativeRowOff/nativeColOff, el cálculo es exacto. */
function anclaLogo({ altoFilaPt = ALTO_FILA_1, altoLogoPx = ALTO_LOGO, ratio = 1 } = {}) {
  const filaEmu = altoFilaPt * EMU_POR_PT
  const logoEmu = altoLogoPx * EMU_POR_PX
  return {
    tl: {
      nativeCol: 0, nativeColOff: MARGEN_PX * EMU_POR_PX,
      nativeRow: 0, nativeRowOff: Math.max(0, Math.round((filaEmu - logoEmu) / 2)),
    },
    ext: { width: Math.round(altoLogoPx * ratio), height: altoLogoPx },
  }
}

// Paleta de CafeteriaMS (los mismos hex que la UI, sin '#')
const NAVY = '0F172A', ORANGE = '6366F1'
const GRAY1 = 'F2F4F7', GRAY2 = 'FFFFFF', LIGHT_ORANGE = 'EEF2FF'

// Marcas en shared/reportBrands.json — lo leen este módulo y config/brands.js.
const datos = require('../../shared/reportBrands.json')
const PUBLIC = path.join(__dirname, '..', '..', 'client', 'public')

// `logo` del JSON es la ruta pública ('/logos/x.png'); aquí se resuelve a disco.
const BRANDS = Object.fromEntries(
  Object.entries(datos.brands).map(([key, b]) => [key, {
    ...b, logo: path.join(PUBLIC, b.logo.replace(/^\//, '')),
  }])
)
const brandOf = key => BRANDS[key] || BRANDS.operador

/* Solo el ÍCONO del operador (cuadrado, sin texto). `logo-horizontal.png` lleva la palabra
   «el operador» en BLANCO —se hizo para la barra azul de la app— y sobre la fila blanca de un
   Excel se pierde. El ícono se ve bien en blanco, y la razón social ya va escrita junto
   a él. Va como OPCIÓN del encabezado (`soloIcono`) y no como marca en el JSON: una
   marca nueva ahí aparecería en el selector de Configuración y se podría asignar a una
   unidad por accidente. */
const LOGO_ICONO = { logo: path.join(PUBLIC, 'logo-icon.png'), ratio: 1 }

// Los logos se leen una vez cada uno: incrustar por hoja tocaría disco de más.
const cache = new Map()
function logoBuffer(key, override) {
  const b = override || brandOf(key)
  if (cache.has(b.logo)) return cache.get(b.logo)
  // Si falta el archivo el reporte sale SIN logo, no falla: un Excel sin
  // imagen sigue siendo entregable; uno que no se genera, no.
  let buf = null
  try { buf = fs.readFileSync(b.logo) } catch { buf = null }
  cache.set(b.logo, buf)
  return buf
}

const rellenar = (cell, argb) => {
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

// Filas 1-4: logo + razón social del operador · cliente · título · período.
// Devuelve la primera fila libre.
function encabezado(ws, { cols, titulo, cliente, from, to, generado, brand, soloIcono = false }) {
  const b = brandOf(brand)
  const lg = soloIcono ? LOGO_ICONO : b          // de dónde salen el archivo y la proporción del logo
  const centro = { horizontal: 'center', vertical: 'middle' }

  /* Fila 1 en BLANCO y el texto JUNTO al logo, no centrado.
     🚨 Dos razones, las dos vistas en el entregable real:
     · El logo de un cliente puede ser una PLACA con fondo propio (Demo Company C es
       un escudo sobre azul): sobre una barra de color se ve como una
       calcomanía pegada encima.
     · La fila va combinada a lo ancho, y en Facturación son ~35 columnas: el
       texto centrado quedaba a media hoja, lejísimos del logo. */
  ws.mergeCells(1, 1, 1, cols)
  const c1 = ws.getCell(1, 1)
  c1.value = RAZON_SOCIAL
  c1.font = { bold: true, color: { argb: b.titulo }, size: 14, name: 'Arial' }
  // La sangría deja libre el ancho del logo (~7 px por carácter en Excel).
  c1.alignment = {
    horizontal: 'left', vertical: 'middle',
    indent: Math.ceil((ALTO_LOGO * lg.ratio + MARGEN_PX * 2) / 7),
  }
  ws.getRow(1).height = ALTO_FILA_1

  const logo = logoBuffer(brand, soloIcono ? LOGO_ICONO : undefined)
  if (logo) {
    const id = ws.workbook.addImage({ buffer: logo, extension: 'png' })
    ws.addImage(id, anclaLogo({ ratio: lg.ratio }))
  }

  ws.mergeCells(2, 1, 2, cols)
  const c2 = ws.getCell(2, 1)
  c2.value = (cliente || '').toUpperCase()
  rellenar(c2, b.cliente)
  c2.font = { bold: true, color: { argb: WHITE }, size: 12, name: 'Arial' }
  c2.alignment = centro
  ws.getRow(2).height = 24

  // Línea de acento bajo el bloque blanco: separa el logo del cuerpo.
  ws.getRow(1).border = { bottom: { style: 'thin', color: { argb: b.acento } } }

  ws.mergeCells(3, 1, 3, cols)
  const c3 = ws.getCell(3, 1)
  c3.value = (titulo || '').toUpperCase()
  c3.font = { bold: true, color: { argb: b.titulo }, size: 12, name: 'Arial' }
  c3.alignment = centro
  c3.border = { bottom: { style: 'medium', color: { argb: b.acento } } }
  ws.getRow(3).height = 22

  ws.mergeCells(4, 1, 4, cols)
  const c4 = ws.getCell(4, 1)
  const periodo = (from || to) ? `Período: ${from || '—'}  →  ${to || '—'}` : 'Período: todo el histórico'
  c4.value = generado ? `${periodo}     ·     Generado: ${generado}` : periodo
  c4.font = { size: 9, name: 'Arial', color: { argb: b.titulo } }
  c4.alignment = centro
  ws.getRow(4).height = 16

  ws.addRow([]).height = 6
  return 6                              // primera fila libre
}

// Fábrica del estilo de celda. Firma POSICIONAL igual a la que cada reporte
// tenía copiada: adoptarla es cambiar la definición, no ~50 llamadas.
const crearSh = (brand, def = {}) => {
  const b = brandOf(brand)
  const { size: dSize = 9, align: dAlign = 'left', color: dColor = b.titulo, wrap = false } = def
  return (cell, bg, bold = false, color = dColor, sz = dSize, align = dAlign) => {
    if (bg) rellenar(cell, bg)
    cell.font = { bold, color: { argb: color }, size: sz, name: 'Arial' }
    cell.alignment = { vertical: 'middle', horizontal: align, wrapText: wrap }
  }
}

// Barra de sección: fondo del título con el texto en el color de acento.
function tituloSeccion(ws, texto, cols, brand) {
  const b = brandOf(brand)
  const r = ws.addRow([texto])
  ws.mergeCells(r.number, 1, r.number, cols)
  const cell = ws.getCell(r.number, 1)
  rellenar(cell, b.seccion)
  cell.font = { bold: true, color: { argb: b.acento }, size: 10, name: 'Arial' }
  cell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 }
  r.height = 20
  return r
}

// Encabezado + filas alternas + total opcional. `aligns` y `formatos` van por
// columna (numFmt); `acento` marca las columnas resaltadas del total.
function tabla(ws, { headers, filas, total, aligns = [], formatos = [], acento = [], brand }) {
  const b = brandOf(brand)
  const sh = crearSh(brand)
  const al = i => aligns[i] || (i === 0 ? 'left' : 'center')

  const h = ws.addRow(headers); h.height = 18
  headers.forEach((_, i) => sh(ws.getCell(h.number, i + 1), b.seccion, true, WHITE, 9, al(i)))

  filas.forEach((fila, idx) => {
    const r = ws.addRow(fila); r.height = 16
    fila.forEach((_, i) => {
      const cell = ws.getCell(r.number, i + 1)
      sh(cell, idx % 2 ? GRAY2 : b.suave, false, b.titulo, 9, al(i))
      if (formatos[i]) cell.numFmt = formatos[i]
    })
  })

  if (!total) return ws.lastRow
  const t = ws.addRow(total); t.height = 20
  total.forEach((_, i) => {
    const cell = ws.getCell(t.number, i + 1)
    const resaltada = acento.includes(i)
    sh(cell, resaltada ? b.acento : b.seccion, true, resaltada ? b.titulo : WHITE, 10, al(i))
    if (formatos[i]) cell.numFmt = formatos[i]
  })
  return t
}

/* Pie de trazabilidad. El reporte es un entregable que sale de CafeteriaMS: si acaba
   circulando fuera, esto dice de dónde salió y quién lo bajó. Es el gemelo del
   pie del Excel del censo, y el complemento del evento `report.download`. */
function pie(ws, { cols, usuario, folio, brand }) {
  if (!usuario && !folio) return null
  const b = brandOf(brand)
  const partes = [
    folio ? `Folio ${folio}` : null,
    usuario ? `Generado por ${usuario}` : null,
    `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
  ].filter(Boolean)
  ws.addRow([]).height = 6
  const r = ws.addRow([partes.join(' · ')])
  ws.mergeCells(r.number, 1, r.number, cols)
  const cell = ws.getCell(r.number, 1)
  cell.font = { size: 8, italic: true, color: { argb: b.titulo }, name: 'Arial' }
  cell.alignment = { horizontal: 'right', vertical: 'middle' }
  r.height = 14
  return r
}

/* Protección de hoja: el entregable se lee y se copia, pero no se escribe
   encima sin la contraseña.
   ⚠️ Es un DISUASOR, no seguridad: renombrando el .xlsx a .zip se edita el XML
   y se quita. Lo que DEMUESTRA una alteración es la huella SHA-256 del folio;
   esto solo evita el retoque casual y el error involuntario.
   La contraseña sale de una variable de entorno — en el repo sería pública.
   Sin ella igual se protege: sin contraseña Excel deja quitarla desde el menú,
   pero el archivo sigue sin editarse por accidente. */
async function proteger(ws) {
  await ws.protect(process.env.EXCEL_PROTECT_PASSWORD || undefined, {
    // Seleccionar y filtrar SÍ: el cliente concilia con estos números y tiene
    // que poder copiarlos a su hoja. Lo que se bloquea es escribir encima.
    selectLockedCells: true,
    selectUnlockedCells: true,
    autoFilter: true,
  })
}

module.exports = {
  NAVY, ORANGE, WHITE, GRAY1, GRAY2, LIGHT_ORANGE, proteger,
  RAZON_SOCIAL, BRANDS, brandOf, encabezado, rellenar, logoBuffer,
  crearSh, tituloSeccion, tabla, pie, anclaLogo,
  ALTO_FILA_1, ALTO_LOGO, EMU_POR_PT, EMU_POR_PX,
}
