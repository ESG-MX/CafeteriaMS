import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* ─────────────────────────────────────────────────────────────────────────
   Lectura/escritura de Excel (reemplazo de `xlsx`, que tenía 3 advisories
   ALTOS sin arreglo).

   Estas pruebas cubren la PARIDAD con lo que hacía
   `XLSX.utils.sheet_to_json(ws, { defval: '' })`, porque de esto depende la
   carga masiva de empleados: si un encabezado deja de casar, el import falla
   en silencio (filas "sin número de empleado") en vez de tronar.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { readRows, writeRows } = require('./excel.js')

// Arma un .xlsx en memoria a partir de una matriz de filas.
async function hoja(filas) {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('Hoja1')
  filas.forEach(f => ws.addRow(f))
  return Buffer.from(await wb.xlsx.writeBuffer())
}

describe('readRows', () => {
  it('usa la primera fila como encabezados', async () => {
    const buf = await hoja([
      ['Numero', 'Nombre', 'Puesto'],
      ['EMP-001', 'Juan Pérez', 'Operador'],
      ['EMP-002', 'María García', 'Analista'],
    ])
    expect(await readRows(buf)).toEqual([
      { Numero: 'EMP-001', Nombre: 'Juan Pérez', Puesto: 'Operador' },
      { Numero: 'EMP-002', Nombre: 'María García', Puesto: 'Analista' },
    ])
  })

  it('las celdas vacías valen "" (no undefined) — paridad con defval', async () => {
    const buf = await hoja([['Numero', 'Nombre', 'Email'], ['EMP-003', 'Ana', null]])
    const [r] = await readRows(buf)
    expect(r.Email).toBe('')
    expect('Email' in r).toBe(true)   // la llave existe aunque esté vacía
  })

  it('conserva los números como números (los límites se leen con parseInt)', async () => {
    const buf = await hoja([['Numero', 'Comida_LimiteDia'], ['EMP-004', 2]])
    expect((await readRows(buf))[0]['Comida_LimiteDia']).toBe(2)
  })

  it('salta las filas totalmente vacías en vez de crear basura', async () => {
    const buf = await hoja([['Numero'], ['EMP-005'], [null], [''], ['EMP-006']])
    expect(await readRows(buf)).toEqual([{ Numero: 'EMP-005' }, { Numero: 'EMP-006' }])
  })

  it('respeta encabezados con guion bajo y acentos', async () => {
    const buf = await hoja([
      ['Numero', 'Servicio de Alimentos_LimiteSemana', 'Área'],
      ['EMP-007', 5, 'Producción'],
    ])
    const [r] = await readRows(buf)
    expect(r['Servicio de Alimentos_LimiteSemana']).toBe(5)
    expect(r['Área']).toBe('Producción')
  })

  it('un archivo sin filas de datos devuelve lista vacía', async () => {
    expect(await readRows(await hoja([['Numero', 'Nombre']]))).toEqual([])
  })

  it('una hoja completamente vacía no truena', async () => {
    expect(await readRows(await hoja([]))).toEqual([])
  })

  it('aplana el texto enriquecido en vez de dar "[object Object]"', async () => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Hoja1')
    ws.addRow(['Numero'])
    ws.addRow([]).getCell(1).value = { richText: [{ text: 'EMP-' }, { text: '008' }] }
    const [r] = await readRows(Buffer.from(await wb.xlsx.writeBuffer()))
    expect(r.Numero).toBe('EMP-008')
  })
})

describe('writeRows → readRows (ida y vuelta)', () => {
  it('lo que se escribe se vuelve a leer igual', async () => {
    const rows = [
      { Numero: 'EMP-001', Nombre: 'Juan Pérez', Comida: 'SI', Comida_LimiteDia: 1 },
      { Numero: 'EMP-002', Nombre: 'María García', Comida: 'NO', Comida_LimiteDia: 0 },
    ]
    const buf = await writeRows({
      rows, sheetName: 'Servicios',
      columns: [
        { header: 'Numero' }, { header: 'Nombre' },
        { header: 'Comida' }, { header: 'Comida_LimiteDia' },
      ],
    })
    expect(await readRows(buf)).toEqual(rows)
  })

  it('devuelve un Buffer (lo que espera res.send)', async () => {
    const buf = await writeRows({ rows: [{ A: 1 }] })
    expect(Buffer.isBuffer(buf)).toBe(true)
    expect(buf.length).toBeGreaterThan(0)
  })
})
