import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

/* La PLANTILLA de la placa: se edita el XML del Excel del cliente. Aquí se comprueba que (1) las cifras y
   los textos quedan donde van, (2) lo demás NO se toca y (3) el archivo sigue siendo un Excel válido. */
const require = createRequire(import.meta.url)
const { llenarPlantilla, ponerCelda } = require('./placaXlsx')
const { mesCompleto } = require('./placa')

const hoja = async (buf) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb.worksheets[0] }
const valor = (ws, a) => { const v = ws.getCell(a).value; return v && v.result !== undefined ? v.result : v }
const secuencia = (n) => Array.from({ length: n }, (_, i) => i + 1)

describe('llenar la plantilla de la placa', () => {
  it('pone el periodo, una cifra por día y los totales', async () => {
    const p = mesCompleto('2026-10')
    const ws = await hoja(await llenarPlantilla({ periodo: p, dias: secuencia(31), costo: 159 }))
    expect(valor(ws, 'A7')).toBe('01 AL 31 DE OCTUBRE DE 2026')
    expect(valor(ws, 'B9')).toBe(1)
    expect(valor(ws, 'AF9')).toBe(31)
    expect(valor(ws, 'AG9')).toBe(496)            // 1+2+…+31
    expect(valor(ws, 'AH9')).toBe(159)
    expect(valor(ws, 'AI9')).toBe(496 * 159)      // total × costo unitario
  })

  it('el TOTAL, el IVA 16 % y el total con IVA', async () => {
    const ws = await hoja(await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: Array(31).fill(10), costo: 159 }))
    const subtotal = 310 * 159                    // 49,290
    expect(valor(ws, 'AI15')).toBe(subtotal)
    expect(valor(ws, 'AI16')).toBeCloseTo(subtotal * 0.16, 2)
    expect(valor(ws, 'AI17')).toBeCloseTo(subtotal * 1.16, 2)
    expect(valor(ws, 'B15')).toBe(10)             // el total de cada día
    expect(valor(ws, 'AG15')).toBe(310)
  })

  it('un mes de 28 días deja en BLANCO los días 29, 30 y 31 (también en la fila de total)', async () => {
    const ws = await hoja(await llenarPlantilla({ periodo: mesCompleto('2026-02'), dias: secuencia(28), costo: 150 }))
    expect(valor(ws, 'AC9')).toBe(28)             // el día 28 sí
    for (const c of ['AD9', 'AE9', 'AF9', 'AD15', 'AE15', 'AF15']) expect(valor(ws, c), c).toBeNull()
    expect(valor(ws, 'A7')).toBe('01 AL 28 DE FEBRERO DE 2026')
    expect(valor(ws, 'AG9')).toBe(406)            // y el total no se contamina
  })

  it('las fechas del pie (las que van en rojo) siguen al mes', async () => {
    const ws = await hoja(await llenarPlantilla({ periodo: mesCompleto('2026-11'), dias: Array(30).fill(1), costo: 159 }))
    const pie = ws.getCell('B23').value.richText.map(t => t.text).join('')
    expect(pie).toContain('[01 de NOVIEMBRE 2026]')
    expect(pie).toContain('[30 de NOVIEMBRE 2026]')
    expect(pie).not.toContain('AGOSTO')
  })

  it('las cinco filas de «SERVICIO INTEGRAL» quedan VACÍAS (total 0) y con el costo de la unidad', async () => {
    const buf = await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: Array(31).fill(5), costo: 120 })
    const ws = await hoja(buf)
    const xml = await (await JSZip.loadAsync(buf)).file('xl/worksheets/sheet1.xml').async('string')
    for (const f of [10, 11, 12, 13, 14]) {
      expect(valor(ws, `B${f}`), `B${f}`).toBeNull()
      expect(valor(ws, `AH${f}`)).toBe(120)
      // exceljs no entrega un resultado 0 de una fórmula compartida: se lee el valor guardado en el XML
      expect(xml, `AG${f}`).toMatch(new RegExp(`<c r="AG${f}"[^>]*>(?:<f[^>]*/>)?<v>0</v></c>`))
      expect(xml, `AI${f}`).toMatch(new RegExp(`<c r="AI${f}"[^>]*>(?:<f[^>]*/>)?<v>0</v></c>`))
    }
  })

  it('🚨 el membrete conserva sus DOS recortes (exceljs los perdería) y el archivo es un Excel válido', async () => {
    const buf = await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: secuencia(31), costo: 159 })
    const zip = await JSZip.loadAsync(buf)
    const dibujo = await zip.file('xl/drawings/drawing1.xml').async('string')
    expect((dibujo.match(/srcRect/g) || []).length).toBe(2)
    expect((await hoja(buf)).getImages()).toHaveLength(2)
  })

  it('Excel recalcula al abrir y la cadena de cálculo (que quedaría con celdas sin fórmula) ya no está', async () => {
    const zip = await JSZip.loadAsync(await llenarPlantilla({ periodo: mesCompleto('2026-02'), dias: secuencia(28), costo: 159 }))
    expect(await zip.file('xl/workbook.xml').async('string')).toContain('fullCalcOnLoad="1"')
    expect(zip.file('xl/calcChain.xml')).toBeNull()
    expect(await zip.file('[Content_Types].xml').async('string')).not.toContain('calcChain')
    expect(await zip.file('xl/_rels/workbook.xml.rels').async('string')).not.toContain('calcChain')
  })

  it('no depende del mes de la plantilla: llenar dos veces da el mismo resultado', async () => {
    const a = await hoja(await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: secuencia(31), costo: 159 }))
    const b = await hoja(await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: secuencia(31), costo: 159 }))
    expect(valor(a, 'AI17')).toBe(valor(b, 'AI17'))
  })
})

describe('ponerCelda', () => {
  const xml = '<row><c r="B9" s="53"><v>1092</v></c><c r="AG9" s="54"><f t="shared" ref="AG9:AG14" si="0">SUM(B9:AF9)</f><v>36158</v></c><c r="B10" s="6"/><c r="A7" s="41" t="s"><v>17</v></c></row>'

  it('cambia el valor y conserva el estilo', () => {
    expect(ponerCelda(xml, 'B9', 7)).toContain('<c r="B9" s="53"><v>7</v></c>')
  })

  it('con fórmula conserva la fórmula y cambia solo el valor guardado', () => {
    expect(ponerCelda(xml, 'AG9', 99)).toContain('<f t="shared" ref="AG9:AG14" si="0">SUM(B9:AF9)</f><v>99</v>')
  })

  it('null deja la celda vacía; soltarFormula también le quita la fórmula', () => {
    expect(ponerCelda(xml, 'B9', null)).toContain('<c r="B9" s="53"/>')
    expect(ponerCelda(xml, 'AG9', null, { soltarFormula: true })).toContain('<c r="AG9" s="54"/>')
  })

  it('una celda vacía recibe valor', () => {
    expect(ponerCelda(xml, 'B10', 5)).toContain('<c r="B10" s="6"><v>5</v></c>')
  })

  it('quita el tipo texto (t="s") si la celda pasa a ser un número', () => {
    expect(ponerCelda(xml, 'A7', 3)).toContain('<c r="A7" s="41"><v>3</v></c>')
  })

  it('una celda que la plantilla no tiene TRUENA: es una plantilla cambiada, no se adivina', () => {
    expect(() => ponerCelda(xml, 'ZZ99', 1)).toThrow(/no tiene la celda ZZ99/)
  })
})

describe('el título del membrete lleva el nombre de la UNIDAD', () => {
  const titulo = async (unidad) => {
    const zip = await JSZip.loadAsync(await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: secuencia(31), costo: 159, unidad }))
    return (await zip.file('xl/drawings/drawing1.xml').async('string')).match(/<a:t>([^<]*)<\/a:t>/)[1]
  }

  it('sustituye el nombre de Demo Company E (escrito a mano en la plantilla) por el de la unidad, en mayúsculas', async () => {
    expect(await titulo('CAM Demo Simple Buenfil')).toBe('CAM DEMO SIMPLE BUENFIL')
  })

  it('🚨 escapa el XML: un nombre con & o < no rompe el archivo', async () => {
    const t = await titulo('Hospital A&B <norte>')
    expect(t).toBe('HOSPITAL A&amp;B &lt;NORTE&gt;')
  })

  it('el archivo sigue siendo un Excel válido con sus dos recortes', async () => {
    const buf = await llenarPlantilla({ periodo: mesCompleto('2026-10'), dias: secuencia(31), costo: 159, unidad: 'Hospital A&B' })
    expect((await hoja(buf)).getImages()).toHaveLength(2)
  })

  it('sin nombre deja el de la plantilla (no truena)', async () => {
    expect(await titulo(undefined)).toBe('HOSPITAL DEMO')
  })
})
