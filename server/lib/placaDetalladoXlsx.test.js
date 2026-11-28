import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* El EXCEL del Reporte Detallado de UN día: que cada cifra quede donde va. El cuadre contra el Reporte Mensual lo hace el servicio. */
const require = createRequire(import.meta.url)
const { construirLibro, tituloDia, letra } = require('./placaDetalladoXlsx')
const { armarDetalle, totalesDeBloque } = require('./placaDetallado')
const { unDia } = require('./placa')

const FECHA = '2026-10-12'
const DATOS = {
  charolas: [
    { dia: FECHA, meal: 'desayuno', piso: 'Planta Baja', dieta: 'Dieta normal', n: 3 },
    { dia: FECHA, meal: 'desayuno', piso: 'Piso 2', dieta: 'Dieta normal', n: 2 },
    { dia: FECHA, meal: 'comida', piso: 'Segundo Piso', dieta: 'Dieta blanda', n: 4 },
  ],
  cantidad: [
    { dia: FECHA, meal: 'comida', concepto: 'Foráneos', n: 10 },
    { dia: FECHA, meal: 'colacion_matutina', concepto: null, n: 15 },
  ],
  compras: [{ dia: FECHA, servicio: 'Desayuno', n: 5 }],
}
const estructura = armarDetalle(DATOS, unDia(FECHA))
const TOTAL = 3 + 2 + 4 + 10 + 15 + 5    // 39

const abrir = async (buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer); return wb }
const valor = (ws, a) => { const v = ws.getCell(a).value; return v && typeof v === 'object' && 'result' in v ? v.result : (v && v.formula ? 0 : v) }
const filaCon = (ws, texto, desde = 1) => {
  let out = null
  ws.eachRow((r, n) => { if (!out && n >= desde && String(r.getCell(1).value ?? '') === texto) out = n })
  return out
}
const libro = (placaDelDia = TOTAL, est = estructura, fecha = FECHA) => construirLibro({ unidad: 'Regional', fecha, estructura: est, placaDelDia })

describe('el libro del Reporte Detallado (un día)', () => {
  it('trae una sola hoja', async () => {
    const { buffer } = await libro()
    expect((await abrir(buffer)).worksheets.map(w => w.name)).toEqual(['Solicitud del día'])
  })

  it('lleva el nombre de la unidad y el DÍA (no un periodo)', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    expect(ws.getCell('A1').value).toBe('REGIONAL')
    expect(ws.getCell('A2').value).toContain('LUNES 12 DE OCTUBRE DE 2026')
    expect(ws.getCell('A4').value).toBe('REQUERIMIENTO PARA EL DÍA: Lunes 12 de octubre de 2026')
  })

  it('es UN solo bloque: no hay otros días ni resumen del mes', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    let titulos = 0
    ws.eachRow(r => { if (String(r.getCell(1).value ?? '').startsWith('REQUERIMIENTO PARA EL DÍA')) titulos += 1 })
    expect(titulos).toBe(1)
  })

  it('cada cifra está en su dieta × servicio × piso y los totales cuadran', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    const normal = filaCon(ws, 'Dieta normal'), blanda = filaCon(ws, 'Dieta blanda')
    // pisos: PB, 2do (2 columnas) → desayuno ocupa B..D (PB, 2do, Total); comida E..G; cena H..J; total día K
    expect(ws.getCell(`B${normal}`).value).toBe(3)                 // normal · desayuno · PB
    expect(ws.getCell(`C${normal}`).value).toBe(2)                 // normal · desayuno · 2do
    expect(valor(ws, `D${normal}`)).toBe(5)                        // normal · desayuno · total
    expect(ws.getCell(`F${blanda}`).value).toBe(4)                 // blanda · comida · 2do
    expect(valor(ws, `K${filaCon(ws, 'GRAN TOTAL')}`)).toBe(TOTAL)
  })

  it('los totales son FÓRMULAS vivas (se pueden auditar en el propio Excel)', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    const gran = filaCon(ws, 'GRAN TOTAL')
    expect(ws.getCell(`K${gran}`).value.formula).toMatch(/^SUM\(/)
    const normal = filaCon(ws, 'Dieta normal')
    expect(ws.getCell(`D${normal}`).value.formula).toBe(`SUM(B${normal}:C${normal})`)
  })

  it('lo SIN piso (foráneos, comedor) va en su renglón, y las colaciones solo cuentan en el total del día', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    const foraneos = filaCon(ws, 'Vales para foráneos'), colacion = filaCon(ws, 'Colación matutina')
    expect(valor(ws, `G${foraneos}`)).toBe(10)                    // total de COMIDA
    expect(valor(ws, `K${foraneos}`)).toBe(10)
    expect(ws.getCell(`G${colacion}`).value).toBeNull()           // sin servicio
    expect(valor(ws, `K${colacion}`)).toBe(15)
  })

  it('el archivo NO lleva hoja de cuadre y el total del día sale de totalesDeBloque', async () => {
    const { buffer, totalDia } = await libro()
    expect((await abrir(buffer)).getWorksheet('Cuadre')).toBeUndefined()
    expect(totalDia).toBe(TOTAL)
  })

  it('un día sin movimiento genera el archivo sin tronar, con total cero', async () => {
    const vacio = armarDetalle({}, unDia('2026-02-03'))
    expect((await libro(0, vacio, '2026-02-03')).totalDia).toBe(0)
  })

  it('el total del libro es el mismo que calcula totalesDeBloque', async () => {
    const { totalDia } = await libro()
    expect(totalDia).toBe(totalesDeBloque(estructura.dias[0], estructura).totalDia)
  })
})

describe('renglón informativo de vales de pacientes', () => {
  const conVales = armarDetalle({ charolas: [
    { dia: FECHA, meal: 'desayuno', piso: 'Planta Baja', dieta: 'Dieta normal', n: 3, vales: 1 },
    { dia: FECHA, meal: 'comida', piso: 'Piso 2', dieta: 'Dieta blanda', n: 4, vales: 4 },
  ] }, unDia(FECHA))

  it('sale debajo de DIETAS POR PISO, por piso y por servicio, y NO cambia el GRAN TOTAL', async () => {
    const ws = (await abrir((await libro(7, conVales)).buffer)).getWorksheet('Solicitud del día')
    const sub = filaCon(ws, 'DIETAS POR PISO'), fila = filaCon(ws, '   Vales de pacientes (ya incluidos en el total)')
    expect(fila).toBe(sub + 1)
    expect(ws.getCell(`B${fila}`).value).toBe(1)                 // desayuno · PB
    expect(valor(ws, `D${fila}`)).toBe(1)                        // desayuno · total
    expect(valor(ws, `G${fila}`)).toBe(4)                        // comida · total
    expect(valor(ws, `K${fila}`)).toBe(5)                        // total del día
    expect(valor(ws, `K${filaCon(ws, 'GRAN TOTAL')}`)).toBe(7)    // los vales ya estaban dentro
  })

  it('sin vales ese día no aparece el renglón', async () => {
    const ws = (await abrir((await libro()).buffer)).getWorksheet('Solicitud del día')
    expect(filaCon(ws, '   Vales de pacientes (ya incluidos en el total)')).toBeNull()
  })
})

describe('utilidades del Excel', () => {
  it('letra de columna', () => {
    expect([1, 26, 27, 28, 52, 53].map(letra)).toEqual(['A', 'Z', 'AA', 'AB', 'AZ', 'BA'])
  })
  it('título del día en español, con la fecha en UTC (no se corre un día)', () => {
    expect(tituloDia('2026-08-25')).toBe('Martes 25 de agosto de 2026')
    expect(tituloDia('2026-10-01')).toBe('Jueves 1 de octubre de 2026')
  })
})
