// ─────────────────────────────────────────────────────────────────────────
// LA PLANTILLA DE LA PLACA — llena el Excel que entrega el cliente (Hospital simple).
//
// 🚨 Se EDITA EL XML de la plantilla, no se reconstruye con exceljs: el membrete (Gobierno de México /
// Hospital simple) son DOS recortes de una misma imagen (`srcRect`) y exceljs no sabe recortar: al
// reescribirlo saldría la hoja completa pegada dos veces. Editando el XML, todo lo demás (recortes,
// colores, combinaciones de celdas, fuentes, impresión a una hoja) queda EXACTAMENTE como lo hizo el
// cliente. Solo se tocan las celdas de cifras, el encabezado de fechas y el texto del pie.
//
// Lo que NO se llena queda como viene: las cinco filas de «SERVICIO INTEGRAL», las firmas y el sello.
// ─────────────────────────────────────────────────────────────────────────
const fs = require('fs')
const path = require('path')
const JSZip = require('jszip')
const { textoPeriodo } = require('./placa')

const PLANTILLA = path.join(__dirname, '..', 'templates', 'placa-mensual.xlsx')

// Columnas de los días 1..31 (B..AF) y de los totales
const COL_DIA = Array.from({ length: 31 }, (_, i) => colLetra(i + 2))
function colLetra(n) {           // 1 → A, 27 → AA
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

const FILA_ENTREGA = 9                 // «DIETAS PREPARADAS (SOLO ENTREGA)»: la única que se llena
const FILAS_INTEGRAL = [10, 11, 12, 13, 14]   // «SERVICIO INTEGRAL» (por camas): quedan vacías
const FILA_TOTAL = 15, FILA_IVA = 16, FILA_TOTAL_IVA = 17
const IVA = 0.16

const redondea = (n) => Math.round(n * 100) / 100

const TITULO_PLANTILLA = 'HOSPITAL DEMO'
const escapaXml = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/* Reemplaza el contenido de UNA celda del XML de la hoja conservando su estilo (`s`).
   `valor` null = celda vacía. Si la celda tiene fórmula, la fórmula se conserva y solo cambia el valor
   guardado (el que ven los visores que no recalculan); si `soltarFormula`, la celda queda vacía del todo. */
function ponerCelda(xml, ref, valor, { soltarFormula = false } = {}) {
  const re = new RegExp(`<c r="${ref}"((?:\\s+[a-zA-Z:]+="[^"]*")*)\\s*(?:/>|>([\\s\\S]*?)</c>)`)
  const m = re.exec(xml)
  if (!m) throw new Error(`La plantilla de la placa no tiene la celda ${ref}`)
  const atributos = m[1].replace(/\s+t="[^"]*"/, '')                 // el valor va a ser numérico
  const formula = soltarFormula ? '' : ((m[2] || '').match(/<f\b[^>]*?(?:\/>|>[\s\S]*?<\/f>)/) || [''])[0]
  const v = valor == null ? '' : `<v>${valor}</v>`
  const nueva = (formula || v) ? `<c r="${ref}"${atributos}>${formula}${v}</c>` : `<c r="${ref}"${atributos}/>`
  return xml.replace(re, () => nueva)
}

/* Llena la plantilla. `dias` = dietas por día (largo = días del mes); `costo` = costo unitario;
   `periodo` = lo que devuelve mesCompleto(); `unidad` = el nombre que va en el título. Devuelve el .xlsx
   como Buffer. */
async function llenarPlantilla({ periodo, dias, costo, unidad }) {
  const zip = await JSZip.loadAsync(fs.readFileSync(PLANTILLA))
  let hoja = await zip.file('xl/worksheets/sheet1.xml').async('string')

  const total = dias.reduce((s, n) => s + n, 0)
  const subtotal = redondea(total * costo)
  const iva = redondea(subtotal * IVA)

  // Días: los que el mes no tiene (29, 30, 31) quedan en BLANCO, tanto en la fila de entrega como en
  // la de total — un 0 en «31 de febrero» se leería como un día sin servicio.
  COL_DIA.forEach((col, i) => {
    const existe = i < periodo.dias
    hoja = ponerCelda(hoja, `${col}${FILA_ENTREGA}`, existe ? dias[i] : null)
    hoja = ponerCelda(hoja, `${col}${FILA_TOTAL}`, existe ? dias[i] : null, { soltarFormula: !existe })
  })

  hoja = ponerCelda(hoja, `AG${FILA_ENTREGA}`, total)
  hoja = ponerCelda(hoja, `AH${FILA_ENTREGA}`, costo)
  hoja = ponerCelda(hoja, `AI${FILA_ENTREGA}`, subtotal)
  // Las cinco filas de servicio integral siguen vacías; su costo unitario sigue al de la unidad
  // (en la plantilla viene escrito el de Regional) y su total queda en 0.
  for (const f of FILAS_INTEGRAL) {
    hoja = ponerCelda(hoja, `AG${f}`, 0)
    hoja = ponerCelda(hoja, `AH${f}`, costo)
    hoja = ponerCelda(hoja, `AI${f}`, 0)
  }
  hoja = ponerCelda(hoja, `AG${FILA_TOTAL}`, total)
  hoja = ponerCelda(hoja, `AI${FILA_TOTAL}`, subtotal)
  hoja = ponerCelda(hoja, `AI${FILA_IVA}`, iva)
  hoja = ponerCelda(hoja, `AI${FILA_TOTAL_IVA}`, redondea(subtotal + iva))
  zip.file('xl/worksheets/sheet1.xml', hoja)

  // Textos (viven en sharedStrings): el encabezado de fechas y el pie con el periodo en rojo.
  let textos = await zip.file('xl/sharedStrings.xml').async('string')
  const reemplaza = (de, a) => {
    if (!textos.includes(de)) throw new Error(`La plantilla de la placa ya no trae el texto «${de}»`)
    textos = textos.split(de).join(a)
  }
  reemplaza('01 AL 31 DE JULIO DE 2026', textoPeriodo(periodo))
  reemplaza('[01 de AGOSTO 2026', `[01 de ${periodo.nombre} ${periodo.anio}`)
  reemplaza('[31 de AGOSTO 2026]', `[${String(periodo.dias).padStart(2, '0')} de ${periodo.nombre} ${periodo.anio}]`)
  zip.file('xl/sharedStrings.xml', textos)

  /* El TÍTULO («HOSPITAL DEMO») no es una celda: es una forma de texto del
     membrete, escrita a mano para Regional. Sin sustituirlo, la placa de cualquier otra unidad saldría con
     el nombre de Demo Company E. Va escapado: un `&` o un `<` en el nombre rompería el XML. */
  if (unidad) {
    let dibujo = await zip.file('xl/drawings/drawing1.xml').async('string')
    if (!dibujo.includes(TITULO_PLANTILLA)) throw new Error('La plantilla de la placa ya no trae el título del membrete')
    dibujo = dibujo.split(`<a:t>${TITULO_PLANTILLA}</a:t>`).join(`<a:t>${escapaXml(String(unidad).toUpperCase())}</a:t>`)
    zip.file('xl/drawings/drawing1.xml', dibujo)
  }

  /* Que Excel recalcule al abrir, y fuera la cadena de cálculo: las celdas de «día 29-31» perdieron su
     fórmula y una cadena que las nombra hace que Excel avise de un archivo dañado. Excel la rehace. */
  let libro = await zip.file('xl/workbook.xml').async('string')
  libro = libro.replace(/<calcPr\b([^>]*?)\/>/, (_, a) => `<calcPr${a.replace(/\s+fullCalcOnLoad="[^"]*"/, '')} fullCalcOnLoad="1"/>`)
  zip.file('xl/workbook.xml', libro)
  zip.remove('xl/calcChain.xml')
  const tipos = await zip.file('[Content_Types].xml').async('string')
  zip.file('[Content_Types].xml', tipos.replace(/<Override[^>]*calcChain[^>]*\/>/, ''))
  const rels = await zip.file('xl/_rels/workbook.xml.rels').async('string')
  zip.file('xl/_rels/workbook.xml.rels', rels.replace(/<Relationship [^>]*calcChain[^>]*\/>/, ''))

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

module.exports = { llenarPlantilla, ponerCelda, PLANTILLA, COL_DIA }
