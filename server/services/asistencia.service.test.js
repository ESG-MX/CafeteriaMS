import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'

/* ─────────────────────────────────────────────────────────────────────────
   REPORTE DE ASISTENCIA — lista de comensales (empleado × día).

   Lo que cuesta caro aquí:
   · Que el TOTAL de cada empleado no sea la suma de sus días, o el gran total
     la suma de todo: salen de la misma matriz.
   · Que el periodo viva en el JOIN: en el WHERE descartaría justo a quienes
     nunca comieron, que es lo que el reporte busca.
   · Que el día sea el LOCAL de la unidad y del momento del cobro.
   · Que sea de UNA unidad y de un rango acotado (una columna por día).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/purchases.repo')
const svc  = require('./asistencia.service.js')

// El driver entrega `dia` como Date en UTC a las 00:00 (columna DATE)
const D = (ymd) => new Date(`${ymd}T00:00:00Z`)
const FILAS = [
  { id: 1, employee_number: '598',  name: 'ANA',   department: 'PAPA', dia: null,           cobros: 0 },
  { id: 2, employee_number: '906',  name: 'BETO',  department: null,   dia: D('2026-11-13'), cobros: 1 },
  { id: 2, employee_number: '906',  name: 'BETO',  department: null,   dia: D('2026-11-14'), cobros: 2 },
  { id: 3, employee_number: '4186', name: 'CARLA', department: 'COSTOS', dia: D('2026-11-15'), cobros: 1 },
]

async function leer(buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  return wb
}
const filasDeDatos = (ws) => {
  const out = []
  ws.eachRow((row) => { out.push(row.values.slice(1)) })
  return out
}
const RANGO = { from: '2026-11-13', to: '2026-11-15' }

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(repo, 'asistenciaPorDia').mockResolvedValue(FILAS)
  vi.spyOn(repo, 'getClientName').mockResolvedValue({ name: 'Demo Company D' })
})

describe('diasDelRango', () => {
  it('lista los días de from a to, inclusive', () => {
    expect(svc.diasDelRango('2026-11-13', '2026-11-15')).toEqual(['2026-11-13', '2026-11-14', '2026-11-15'])
    expect(svc.diasDelRango('2026-11-17', '2026-11-17')).toEqual(['2026-11-17'])
  })

  it('cruza el fin de mes y de año', () => {
    expect(svc.diasDelRango('2026-12-30', '2027-01-02'))
      .toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'])
  })

  it('🚨 sin fechas, con una sola o con una que no existe se rechaza (400), no se asume un rango', () => {
    for (const [from, to] of [[undefined, undefined], ['2026-11-01', undefined], ['', '2026-11-05'],
                              ['2026-02-30', '2026-03-05'], ['basura', '2026-11-05'], ['2026-11-01; DROP', '2026-11-05']])
      expect(() => svc.diasDelRango(from, to), `${from} → ${to}`).toThrow(/rango de fechas/i)
    try { svc.diasDelRango(undefined, undefined) } catch (e) { expect(e.status).toBe(400) }
  })

  it('desde posterior a hasta se rechaza', () => {
    expect(() => svc.diasDelRango('2026-11-10', '2026-11-01')).toThrow(/posterior/i)
  })

  it('el máximo es MAX_DIAS: justo ese pasa, uno más no', () => {
    expect(svc.diasDelRango('2026-01-01', '2026-04-03')).toHaveLength(svc.MAX_DIAS)   // 93 días
    expect(() => svc.diasDelRango('2026-01-01', '2026-04-04')).toThrow(/máximo/i)
  })
})

describe('etiquetaDia', () => {
  it('DD/MMM en mayúsculas y en español', () => {
    expect(svc.etiquetaDia('2026-11-17')).toBe('17/NOV')
    expect(svc.etiquetaDia('2026-01-03')).toBe('03/ENE')
    expect(svc.etiquetaDia('2026-08-09')).toBe('09/AGO')
    expect(svc.etiquetaDia('2026-12-31')).toBe('31/DIC')
  })
})

describe('armarMatriz', () => {
  const dias = svc.diasDelRango(RANGO.from, RANGO.to)

  it('una fila por empleado, con 0 donde no comió', () => {
    const { empleados } = svc.armarMatriz(FILAS, dias)
    expect(empleados.map(e => e.nombre)).toEqual(['ANA', 'BETO', 'CARLA'])
    expect(empleados[0].porDia).toEqual([0, 0, 0])
    expect(empleados[1].porDia).toEqual([1, 2, 0])
    expect(empleados[2].porDia).toEqual([0, 0, 1])
  })

  it('🚨 el total del empleado es la suma de sus días y el gran total, la suma de todo', () => {
    const { empleados, totalesPorDia, granTotal } = svc.armarMatriz(FILAS, dias)
    expect(empleados.map(e => e.total)).toEqual([0, 3, 1])
    expect(totalesPorDia).toEqual([1, 2, 1])
    expect(granTotal).toBe(4)
    expect(totalesPorDia.reduce((a, b) => a + b, 0)).toBe(empleados.reduce((a, e) => a + e.total, 0))
  })

  it('el área vacía sale en blanco, no «null»', () => {
    const { empleados } = svc.armarMatriz(FILAS, dias)
    expect(empleados[1].area).toBe('')
    expect(empleados[2].area).toBe('COSTOS')
  })

  it('un día fuera del rango se ignora en vez de romper o sumarse donde no es', () => {
    const { empleados, granTotal } = svc.armarMatriz(
      [...FILAS, { id: 9, employee_number: '9', name: 'ZETA', department: null, dia: D('2026-12-25'), cobros: 5 }], dias)
    expect(empleados.find(e => e.nombre === 'ZETA').total).toBe(0)
    expect(granTotal).toBe(4)
  })

  it('el día llega como Date en UTC: se lee con los campos UTC, sin desfasarlo', () => {
    // 2026-11-14 00:00 UTC es el 13 a las 18:00 en México: leído en local caería un día antes
    const { empleados } = svc.armarMatriz([{ id: 1, employee_number: '1', name: 'X', department: null,
      dia: new Date('2026-11-14T00:00:00Z'), cobros: 1 }], dias)
    expect(empleados[0].porDia).toEqual([0, 1, 0])
  })
})

describe('buildAsistenciaReport', () => {
  it('🚨 sin unidad se rechaza: «todos los clientes» mezclaría padrones', async () => {
    await expect(svc.buildAsistenciaReport({ clientId: null, ...RANGO })).rejects.toMatchObject({ status: 400 })
  })

  it('🚨 un rango inválido se rechaza ANTES de consultar la base', async () => {
    await expect(svc.buildAsistenciaReport({ clientId: 14, from: '', to: '' })).rejects.toMatchObject({ status: 400 })
    expect(repo.asistenciaPorDia).not.toHaveBeenCalled()
  })

  it('arma UNA hoja: ID, nombre, área, un día por columna y TOTAL', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO, usuario: 'Juan' })
    const wb = await leer(r.buffer)
    expect(wb.worksheets.map(w => w.name)).toEqual(['Asistencia'])
    const filas = filasDeDatos(wb.getWorksheet('Asistencia'))
    const encabezado = filas.find(f => f[0] === 'ID')
    expect(encabezado).toEqual(['ID', 'NOMBRE COMPLETO', 'ÁREA', '13/NOV', '14/NOV', '15/NOV', 'TOTAL'])
    expect(filas.find(f => f[0] === '906')).toEqual(['906', 'BETO', '', 1, 2, 0, 3])
    expect(filas.find(f => f[0] === '598')).toEqual(['598', 'ANA', 'PAPA', 0, 0, 0, 0])
  })

  it('lleva una fila TOTAL con la suma de cada día y el gran total', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    const filas = filasDeDatos((await leer(r.buffer)).getWorksheet('Asistencia'))
    expect(filas.find(f => f[0] === 'TOTAL')).toEqual(['TOTAL', '', '', 1, 2, 1, 4])
  })

  it('el resumen cuenta empleados, quién consumió, días y cobros', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    expect(r.resumen).toEqual({ empleados: 3, conConsumo: 2, sinConsumo: 1, dias: 3, cobros: 4 })
  })

  it('le pide a la base el periodo y la unidad que se eligieron', async () => {
    await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    expect(repo.asistenciaPorDia).toHaveBeenCalledWith({ clientId: 14, ...RANGO })
  })

  it('🚨 el logo es SOLO el ícono: el horizontal trae «el operador» en blanco y se pierde en la fila blanca', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    const wb = await leer(r.buffer)
    const publico = path.resolve(__dirname, '../../client/public')
    const icono = fs.readFileSync(path.join(publico, 'logo-icon.png'))
    const horizontal = fs.readFileSync(path.join(publico, 'logo-horizontal.png'))
    const medios = wb.model.media.map(m => Buffer.from(m.buffer))
    expect(medios.length).toBeGreaterThan(0)
    expect(medios.every(m => m.equals(icono))).toBe(true)
    expect(medios.some(m => m.equals(horizontal))).toBe(false)
  })

  it('el Excel no trae «null» en ninguna celda', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    expect(JSON.stringify(filasDeDatos((await leer(r.buffer)).getWorksheet('Asistencia')))).not.toMatch(/null/i)
  })

  it('lleva folio y huella para poder demostrar si el archivo fue alterado', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO, usuario: 'Juan' })
    expect(r.folio).toMatch(/^CMS-\d{8}-[0-9A-F]{6}$/)
    expect(r.huella).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(filasDeDatos((await leer(r.buffer)).getWorksheet('Asistencia')))).toContain(r.folio)
  })

  it('el nombre del archivo lleva el rango y no admite caracteres raros del query', async () => {
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    expect(r.filename).toBe('asistencia_comedor_2026-11-13_2026-11-15.xlsx')
  })

  it('con el padrón vacío igual se genera (solo encabezado y total en cero)', async () => {
    repo.asistenciaPorDia.mockResolvedValue([])
    const r = await svc.buildAsistenciaReport({ clientId: 14, ...RANGO })
    expect(r.resumen).toEqual({ empleados: 0, conConsumo: 0, sinConsumo: 0, dias: 3, cobros: 0 })
    expect((await leer(r.buffer)).worksheets).toHaveLength(1)
  })

  it('con 93 días genera las columnas de todos', async () => {
    repo.asistenciaPorDia.mockResolvedValue([])
    const r = await svc.buildAsistenciaReport({ clientId: 14, from: '2026-01-01', to: '2026-04-03' })
    expect(r.resumen.dias).toBe(93)
    const enc = filasDeDatos((await leer(r.buffer)).getWorksheet('Asistencia')).find(f => f[0] === 'ID')
    expect(enc).toHaveLength(3 + 93 + 1)
  })
})

describe('asistenciaPorDia — el SQL', () => {
  const llamar = async (args) => {
    const db = require('../db')
    const spy = vi.spyOn(db, 'allAsync').mockResolvedValue([])
    // la función real, no la simulada de arriba
    repo.asistenciaPorDia.mockRestore()
    await repo.asistenciaPorDia(args)
    const [sql, params] = spy.mock.calls[0]
    return { sql, params }
  }

  it('🚨 el periodo va en el JOIN, no en el WHERE (si no, los que nunca comieron desaparecen)', async () => {
    const { sql } = await llamar({ clientId: 14, ...RANGO })
    const [antes, resto] = sql.split('WHERE')
    const donde = resto.split('GROUP BY')[0]          // el GROUP BY SÍ repite la expresión del día
    expect(antes).toMatch(/LEFT JOIN purchases p[\s\S]*>= \?[\s\S]*<= \?/)
    expect(donde).not.toMatch(/created_at|captured_at|>= \?|<= \?/)
  })

  it('los parámetros van en el orden del texto: poda, desde, hasta, unidad', async () => {
    const { params } = await llamar({ clientId: 14, ...RANGO })
    expect(params).toEqual(['2026-11-13', '2026-11-13', '2026-11-15', 14])
  })

  it('solo cobros aprobados, solo empleados ACTIVOS y el día LOCAL del momento del cobro', async () => {
    const { sql } = await llamar({ clientId: 14, ...RANGO })
    expect(sql).toContain("p.status='approved'")
    expect(sql).toContain('e.active = 1')
    expect(sql).toContain('COALESCE(p.captured_at, p.created_at)')
    expect(sql).toContain('timezone_offset')
  })

  it('agrupa por empleado y por día, y ordena por número de empleado numérico', async () => {
    const { sql } = await llamar({ clientId: 14, ...RANGO })
    expect(sql).toMatch(/GROUP BY e\.id, e\.employee_number, e\.name, e\.department,/)
    expect(sql).toMatch(/ORDER BY TRY_CAST\(e\.employee_number AS BIGINT\)/)
  })

  it('la poda por created_at es una cota inferior (desde − 1 día), nunca superior', async () => {
    const { sql } = await llamar({ clientId: 14, ...RANGO })
    expect(sql).toMatch(/p\.created_at >= DATEADD\(DAY, -1, CAST\(\? AS DATE\)\)/)
    expect(sql).not.toMatch(/p\.created_at <=/)
  })
})

describe('la ruta', () => {
  const ruta = fs.readFileSync(path.resolve(__dirname, '../routes/purchases.js'), 'utf8')
  const bloque = ruta.slice(ruta.indexOf("'/report/asistencia'"), ruta.indexOf("'/consumo'"))

  it('🚨 exige el permiso de REPORTES (el ADC y el operador; un kiosco o un gestor no la bajan)', () => {
    expect(bloque).toContain('requireFeature(F.REPORTES)')
  })

  it('se audita con folio y huella', () => {
    expect(bloque).toContain("action: 'report.download'")
    expect(bloque).toContain('Folio ${r.folio}')
    expect(bloque).toContain('SHA-256 ${r.huella}')
  })

  it('el resumen de la bitácora usa los campos que el servicio devuelve', () => {
    for (const campo of ['empleados', 'conConsumo', 'sinConsumo', 'dias', 'cobros'])
      expect(bloque).toContain(`r.resumen.${campo}`)
  })

  it('el alcance sale del token, no del cuerpo', () => {
    expect(bloque).toContain('scope(req)')
  })
})
