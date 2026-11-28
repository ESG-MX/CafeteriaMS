import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   TOPES DE LECTURA DEL EXCEL.

   multer limita solo los bytes COMPRIMIDOS (10 MB): un .xlsx pequeño puede
   inflarse a cientos de MB o declarar una fila enorme, y exceljs lo cargaba entero
   en el único proceso de Node, que sirve a todas las empresas.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const JSZip = require('jszip')
const { readRows, writeRows } = require('./excel.js')

// Un xlsx real pero con el tamaño descomprimido DECLARADO en el directorio central
// reescrito: se prueba el tope sin generar cientos de MB.
async function xlsxQueDeclara(bytes) {
  const buf = Buffer.from(await writeRows({ rows: [{ A: 'x' }], columns: [{ header: 'A', width: 10 }] }))
  const i = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))          // primer encabezado del directorio central
  buf.writeUInt32LE(bytes, i + 24)
  return buf
}

describe('lo que NO es un xlsx se rechaza con 400', () => {
  it('texto plano o un csv', async () => {
    await expect(readRows(Buffer.from('a,b\n1,2\n'))).rejects.toMatchObject({ status: 400 })
  })
  it('vacío o truncado', async () => {
    await expect(readRows(Buffer.alloc(0))).rejects.toMatchObject({ status: 400 })
    await expect(readRows(Buffer.from('PK\x03\x04 truncado'))).rejects.toMatchObject({ status: 400 })
  })
})

describe('tamaño descomprimido', () => {
  it('un xlsx normal pasa', async () => {
    const buf = Buffer.from(await writeRows({ rows: [{ A: 'hola' }], columns: [{ header: 'A', width: 10 }] }))
    expect(await readRows(buf)).toEqual([{ A: 'hola' }])
  })

  it('uno que declara cientos de MB al abrirse se rechaza ANTES de parsearlo', async () => {
    await expect(readRows(await xlsxQueDeclara(300 * 1024 * 1024)))
      .rejects.toMatchObject({ status: 400, message: expect.stringMatching(/demasiado grande/i) })
  })

  it('un zip con demasiadas partes no es un Excel', async () => {
    const z = new JSZip()
    for (let i = 0; i < 250; i++) z.file(`p${i}.xml`, 'x')
    const buf = await z.generateAsync({ type: 'nodebuffer' })
    await expect(readRows(buf)).rejects.toMatchObject({ status: 400 })
  })
})

describe('filas', () => {
  it('una hoja con más de 20,000 filas se rechaza', async () => {
    const rows = Array.from({ length: 20_005 }, (_, i) => ({ A: i }))
    const buf = Buffer.from(await writeRows({ rows, columns: [{ header: 'A', width: 10 }] }))
    await expect(readRows(buf)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/filas/i) })
  }, 30_000)
})
