import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* ─────────────────────────────────────────────────────────────────────────
   REPORTES DE HOSPITAL.

   ⚠️ Clave de estas pruebas: `mssql` devuelve las columnas SQL `DATE` como
   objetos Date de JavaScript, NO como texto. Los dobles de aquí imitan eso a
   propósito — con strings, el bug de agrupación por fecha no se reproduce y
   las pruebas darían verde con el reporte roto.

   Ver el patrón createRequire en comandas.service.test.js.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/comandas.repo')
const { buildReport } = require('./comandaReport.service.js')

// Como las entrega el driver: DATE → Date en UTC medianoche.
const fecha = ymd => new Date(`${ymd}T00:00:00.000Z`)

const FILAS = [
  { service_date: fecha('2026-07-25'), meal: 'desayuno', diet_name: 'Normal',    service_name: 'Servicio de Alimentos', service_price: 73 },
  { service_date: fecha('2026-07-25'), meal: 'comida',   diet_name: 'Diabético', service_name: 'Servicio de Alimentos', service_price: 73 },
  { service_date: fecha('2026-07-26'), meal: 'comida',   diet_name: 'Normal',    service_name: 'Servicio de Alimentos', service_price: 73 },
  { service_date: fecha('2026-07-26'), meal: 'cena',     diet_name: 'Blanda',    service_name: 'Dieta Especial',        service_price: 100 },
  { service_date: fecha('2026-07-27'), meal: 'comida',   diet_name: 'Normal',    service_name: null,                    service_price: null },
]

beforeEach(() => {
  vi.spyOn(repo, 'getClientName').mockResolvedValue({ name: 'Demo Company C' })
  // Identidad visual del entregable (lib/excelBrand.js)
  vi.spyOn(repo, 'getClientBrand').mockResolvedValue({ report_brand: 'demo-c' })
  vi.spyOn(repo, 'billingRows').mockResolvedValue(FILAS)
  vi.spyOn(repo, 'detailRows').mockResolvedValue(FILAS.map(f => ({ ...f, patient_name: 'Juan Pérez' })))
})
afterEach(() => vi.restoreAllMocks())

// Abre el buffer generado y devuelve la hoja, para poder inspeccionar celdas.
async function abrir(buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  return wb.worksheets[0]
}
const filaQueEmpiezaCon = (ws, texto) => {
  let out = null
  ws.eachRow(r => { if (!out && String(r.getCell(1).value ?? '').trim() === texto) out = r })
  return out
}

// Los servicios salen en bloques, así que "la primera fila Desayuno" puede ser
// de otro servicio. Esto devuelve las filas DEL bloque de un servicio dado.
const bloqueDe = (ws, servicio, dias) => {
  const filas = []
  ws.eachRow(r => filas.push(r))
  const ini = filas.findIndex(r => String(r.getCell(1).value ?? '').trim() === servicio)
  if (ini < 0) return {}
  const out = {}
  for (const r of filas.slice(ini + 1)) {
    const etiqueta = String(r.getCell(1).value ?? '').trim()
    if (!etiqueta) break                                  // fin del bloque
    out[etiqueta] = r.getCell(2 + dias).value             // columna TOTAL
    if (etiqueta === 'TOTAL DEL SERVICIO') break
  }
  return out
}

describe('reporte de Facturación', () => {
  const params = {
    template: 'facturacion', role: 'super_admin', clientIdParam: 1,
    from: '2026-07-25', to: '2026-07-29',
  }

  it('cuenta las comandas por día (no las pierde por el formato de fecha)', async () => {
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)

    // 'Servicio de Alimentos' tiene 3 comandas: 1 desayuno + 2 comidas.
    const alimentos = bloqueDe(ws, 'Servicio de Alimentos', 5)   // 5 días en el rango
    expect(alimentos['Desayuno']).toBe(1)
    expect(alimentos['Comida']).toBe(2)
    expect(alimentos['Cena']).toBe(0)
    expect(alimentos['TOTAL DEL SERVICIO']).toBe(3)

    // 'Dieta Especial' solo tiene una cena
    expect(bloqueDe(ws, 'Dieta Especial', 5)['TOTAL DEL SERVICIO']).toBe(1)
  })

  it('el gran total refleja el importe real, no $0', async () => {
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)
    const gran = filaQueEmpiezaCon(ws, 'TOTAL A FACTURAR')
    // 3 × $73 (Alimentos) + 1 × $100 (Especial) + 1 sin servicio × $0 = $319
    expect(gran.getCell(4 + 5).value).toBe(319)
  })

  /* ── Doble charola = 2 × el mismo servicio ─────────────────────────────
     Es la razón de que exista `qty`: si la cantidad no multiplicara, una doble
     charola se facturaría como una sencilla y el hospital pagaría de menos. */
  it('la cantidad multiplica: una doble charola cuenta y cobra por dos', async () => {
    repo.billingRows.mockResolvedValue([
      { service_date: fecha('2026-07-25'), meal: 'comida', diet_name: 'Blanda',
        service_name: 'Dieta Especial', service_price: 100, qty: 2 },
    ])
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)

    expect(bloqueDe(ws, 'Dieta Especial', 5)['TOTAL DEL SERVICIO']).toBe(2)
    expect(filaQueEmpiezaCon(ws, 'TOTAL A FACTURAR').getCell(4 + 5).value).toBe(200)
  })

  it('una comanda con VARIOS cargos suma en cada servicio', async () => {
    // Misma charola: servicio base + porción doble. Son dos renglones del JOIN.
    repo.billingRows.mockResolvedValue([
      { service_date: fecha('2026-07-25'), meal: 'comida', diet_name: 'Normal',
        service_name: 'Servicio de Alimentos', service_price: 73, qty: 1 },
      { service_date: fecha('2026-07-25'), meal: 'comida', diet_name: 'Normal',
        service_name: 'Porción Doble', service_price: 35, qty: 1 },
    ])
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)

    expect(bloqueDe(ws, 'Servicio de Alimentos', 5)['TOTAL DEL SERVICIO']).toBe(1)
    expect(bloqueDe(ws, 'Porción Doble', 5)['TOTAL DEL SERVICIO']).toBe(1)
    expect(filaQueEmpiezaCon(ws, 'TOTAL A FACTURAR').getCell(4 + 5).value).toBe(108)
  })

  it('sin qty (dato viejo) cuenta como 1, no como 0', async () => {
    // Las comandas migradas no traen la columna: no deben desaparecer del total.
    repo.billingRows.mockResolvedValue([
      { service_date: fecha('2026-07-25'), meal: 'comida', diet_name: 'Normal',
        service_name: 'Servicio de Alimentos', service_price: 73 },
    ])
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)
    expect(filaQueEmpiezaCon(ws, 'TOTAL A FACTURAR').getCell(4 + 5).value).toBe(73)
  })

  it('agrupa las comandas sin servicio en su propio bloque', async () => {
    const { buffer } = await buildReport(params)
    const ws = await abrir(buffer)
    expect(filaQueEmpiezaCon(ws, 'Sin servicio asignar')).toBeTruthy()
  })

  it('sin datos no truena: produce el Excel con encabezados', async () => {
    repo.billingRows.mockResolvedValue([])
    const { buffer, filename } = await buildReport(params)
    expect(filename).toBe('reporte_facturacion.xlsx')
    const ws = await abrir(buffer)
    expect(filaQueEmpiezaCon(ws, 'TOTAL A FACTURAR')).toBeTruthy()
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   🚨 UN TIEMPO DE COMIDA NUEVO NO PUEDE PERDERSE EN SILENCIO.

   Los tres tiempos estaban CABLEADOS en los dos reportes: en Facturación como
   un array literal, y en el Cierre como `{desayuno:0, comida:0, cena:0}` con
   un `if (byMeal[r.meal] !== undefined)` que descartaba lo demás. Las
   colaciones se guardaban bien y los Excel las tiraban — o sea, seguir sin
   facturar ~$9,875 al mes creyendo lo contrario.
───────────────────────────────────────────────────────────────────────── */
describe('tiempos de comida fuera de los tres con ventana', () => {
  const COLACIONES = [
    { service_date: fecha('2026-07-25'), meal: 'colacion_matutina',   diet_name: null, bulk_qty: 16,
      service_name: 'Servicios Adicionales', service_price: 5, qty: 16 },
    { service_date: fecha('2026-07-26'), meal: 'colacion_vespertina', diet_name: null, bulk_qty: 19,
      service_name: 'Servicios Adicionales', service_price: 5, qty: 19 },
  ]
  const texto = async (buffer) => {
    const ws = await abrir(buffer)
    let t = ''
    ws.eachRow(r => r.eachCell(c => { t += ` ${c.value}` }))
    return t
  }

  it('las colaciones aparecen en el reporte de Facturación', async () => {
    repo.billingRows.mockResolvedValue([...FILAS, ...COLACIONES])
    const { buffer } = await buildReport({
      template: 'facturacion', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    expect(await texto(buffer)).toContain('Colación matutina')
  })

  it('y su importe se suma con qty (16 × $5)', async () => {
    repo.billingRows.mockResolvedValue(COLACIONES)
    const { buffer } = await buildReport({
      template: 'facturacion', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    const ws = await abrir(buffer)
    let total = 0
    ws.eachRow(r => r.eachCell(c => { if (typeof c.value === 'number') total = Math.max(total, c.value) }))
    expect(total).toBe((16 + 19) * 5)
  })

  it('aparecen también en el Cierre de comandas', async () => {
    vi.spyOn(repo, 'reportRows').mockResolvedValue([...FILAS, ...COLACIONES])
    const { buffer } = await buildReport({
      template: 'hospital', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    expect(await texto(buffer)).toContain('Colación matutina')
  })

  // 16 colaciones son 16 raciones, no una comanda.
  it('el Cierre las cuenta por cantidad, no de a una', async () => {
    vi.spyOn(repo, 'reportRows').mockResolvedValue(COLACIONES)
    const { buffer } = await buildReport({
      template: 'hospital', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    expect(await texto(buffer)).toContain('16')
  })
})

/* Protección de hoja: el entregable se lee y se copia, pero no se escribe
   encima. ⚠️ Es un disuasor, no seguridad — quien renombre el .xlsx a .zip la
   quita. Lo que DEMUESTRA una alteración es la huella del folio. */
describe('protección del entregable', () => {
  it.each(['hospital', 'detallado', 'facturacion'])('el reporte "%s" sale protegido', async (template) => {
    vi.spyOn(repo, 'reportRows').mockResolvedValue(FILAS)
    const { buffer } = await buildReport({
      template, role: 'super_admin', clientIdParam: 1, from: '2026-07-25', to: '2026-07-29',
    })
    const ws = await abrir(buffer)
    expect(ws.sheetProtection?.sheet).toBe(true)
  })

  // El cliente concilia con estos números: tiene que poder copiarlos.
  it('deja seleccionar y filtrar, que es lo que el cliente necesita', async () => {
    vi.spyOn(repo, 'reportRows').mockResolvedValue(FILAS)
    const { buffer } = await buildReport({
      template: 'facturacion', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    const p = (await abrir(buffer)).sheetProtection
    expect(p.selectLockedCells).not.toBe(false)
    expect(p.autoFilter).toBe(true)
  })
})

/* La columna de ubicación se rotula según el FORMATO de la unidad: simple → Piso
   (se captura un piso), detallado → Cama (Demo Company C NO cambia). Sin unidad hay
   filas de los dos formatos y lleva los dos nombres. */
describe('reporte Detallado — columna Piso / Cama', () => {
  const encabezado = async (cliente, params = {}) => {
    if (cliente) repo.getClientName.mockResolvedValue({ name: 'U', ...cliente })
    const { buffer } = await buildReport({
      template: 'detallado', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29', ...params,
    })
    const ws = await abrir(buffer)
    return filaQueEmpiezaCon(ws, 'Fecha').getCell(3).value
  }

  it('unidad en formato simple (o dual simple) → "Piso"', async () => {
    expect(await encabezado({ comanda_mode: 'simple' })).toBe('Piso')
  })

  it('una unidad sin modo guardado se trata como simple', async () => {
    expect(await encabezado({ comanda_mode: null })).toBe('Piso')
  })

  it('🚨 unidad en formato detallado (Demo Company C) conserva "Cama"', async () => {
    expect(await encabezado({ comanda_mode: 'detailed' })).toBe('Cama')
  })

  it('sin unidad (todas) lleva los dos nombres', async () => {
    expect(await encabezado(null, { clientIdParam: undefined })).toBe('Cama / Piso')
  })
})

/* El piso es texto libre de hasta 50 caracteres: la columna no puede quedar en 8 ni las filas
   en un alto fijo (el cliente tuvo que arreglar el Excel a mano, 14-oct). */
describe('reporte Detallado — anchos y altos de fila', () => {
  const { anchosDetallado, altoDeFila } = require('./comandaReport.service.js')
  const PISO_LARGO = 'Cuarto Piso - Traumatología y Ortopedia pediátrica'   // 50 caracteres

  it('en formato simple la columna del piso es ancha y «Capturó» cabe', () => {
    const a = anchosDetallado('simple', 1)
    expect(a[2]).toBeGreaterThanOrEqual(26)
    expect(a[9]).toBeGreaterThanOrEqual(18)
  })

  it('sin unidad (todas) también va ancha: lleva pisos', () => {
    expect(anchosDetallado(null, undefined)[2]).toBeGreaterThanOrEqual(26)
  })

  it('🚨 Demo Company C (detallado) conserva los anchos de siempre', () => {
    expect(anchosDetallado('detailed', 1)).toEqual([11, 10, 8, 26, 20, 18, 13, 18, 30, 14])
  })

  it('una fila de una sola línea conserva el alto mínimo', () => {
    expect(altoDeFila(['2026-10-14', 'Cena', '5', '', '', 'Dieta blanda', '', '', '', 'cap'], anchosDetallado('simple', 1))).toBe(16)
  })

  it('un piso largo o un comentario de 200 caracteres hacen la fila más alta', () => {
    const a = anchosDetallado('simple', 1)
    const base = ['2026-10-14', 'Cena', '5', '', '', 'Dieta blanda', '', '', '', 'cap']
    const conPiso = [...base]; conPiso[2] = PISO_LARGO
    const conComentario = [...base]; conComentario[8] = 'x'.repeat(200)
    expect(altoDeFila(conPiso, a)).toBeGreaterThan(16)
    expect(altoDeFila(conComentario, a)).toBeGreaterThan(altoDeFila(conPiso, a))
  })

  it('el alto lo manda la columna que más se parte', () => {
    const a = anchosDetallado('simple', 1)
    const v = ['2026-10-14', 'Cena', '5', '', '', 'Dieta blanda', '', '', 'y'.repeat(100), 'cap']
    const w = [...v]; w[8] = 'y'.repeat(200)
    expect(altoDeFila(w, a)).toBeGreaterThan(altoDeFila(v, a))
  })

  it('valores vacíos o nulos no truenan', () => {
    expect(altoDeFila([null, undefined, '', 0], [10, 10, 10, 10])).toBe(16)
  })

  it('el archivo generado trae los anchos y altos nuevos', async () => {
    repo.getClientName.mockResolvedValue({ name: 'U', comanda_mode: 'simple' })
    repo.detailRows.mockResolvedValue([{ service_date: fecha('2026-07-25'), meal: 'cena', bed_number: PISO_LARGO,
      diet_name: 'Dieta blanda', comments: 'x'.repeat(200), created_by_name: 'Comandas_Regional' }])
    const { buffer } = await buildReport({ template: 'detallado', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29' })
    const ws = await abrir(buffer)
    expect(ws.getColumn(3).width).toBeGreaterThanOrEqual(26)
    const fila = filaQueEmpiezaCon(ws, '2026-07-25')
    expect(fila.height).toBeGreaterThan(30)
  })
})

describe('reporte Detallado', () => {
  it('escribe la fecha en formato ISO, no como texto de Date', async () => {
    const { buffer } = await buildReport({
      template: 'detallado', role: 'super_admin', clientIdParam: 1,
      from: '2026-07-25', to: '2026-07-29',
    })
    const ws = await abrir(buffer)
    let encontrada = null
    ws.eachRow(r => { const v = String(r.getCell(1).value ?? ''); if (!encontrada && /^\d{4}-\d{2}-\d{2}$/.test(v)) encontrada = v })
    expect(encontrada).toBe('2026-07-25')
  })
})

/* Columna «Folio de vale» del Detallado: solo cuando hay vales con folio en el rango, y al FINAL,
   para que el Excel de Demo Company C (sin vales con folio) salga idéntico y nada se corra. */
describe('reporte Detallado — folio de vale', () => {
  const params = { role: 'super_admin', clientIdParam: 1, from: '2026-07-25', to: '2026-07-27', usuario: 'x', template: 'detallado' }
  const encabezados = async () => {
    const { buffer } = await buildReport(params)
    const fila = filaQueEmpiezaCon(await abrir(buffer), 'Fecha')
    const out = []
    fila.eachCell(c => out.push(c.value))
    return { fila, out, ws: await abrir(buffer) }
  }

  it('🚨 sin ningún folio, las columnas son las de siempre (Demo Company C no cambia)', async () => {
    const { out } = await encabezados()
    expect(out).toEqual(['Fecha', 'Horario', 'Piso', 'Paciente', 'Área', 'Dieta', 'Consistencia', 'Doble charola', 'Observaciones', 'Capturó'])
  })

  it('con vales con folio agrega «Folio de vale» al final y lo llena', async () => {
    vi.spyOn(repo, 'detailRows').mockResolvedValue([
      { ...FILAS[0], patient_name: null, bed_number: '5', vale_folio: 'DEMOE31-V00001' },
      { ...FILAS[1], patient_name: null, bed_number: '5', vale_folio: null },
    ])
    const { out, ws } = await encabezados()
    expect(out.at(-1)).toBe('Folio de vale')
    expect(out).toHaveLength(11)
    const datos = []
    ws.eachRow(r => { if (String(r.getCell(1).value).startsWith('2026-')) datos.push(r.getCell(11).value) })
    expect(datos).toEqual(['DEMOE31-V00001', ''])
  })

  it('llevaFolio mira cualquier fila del rango', () => {
    const { llevaFolio } = require('./comandaReport.service.js')
    expect(llevaFolio([{}, { vale_folio: 'X-V00001' }])).toBe(true)
    expect(llevaFolio([{}, { vale_folio: null }])).toBe(false)
    expect(llevaFolio(undefined)).toBe(false)
  })
})

/* Las filas por CANTIDAD salían en blanco en el Detallado: no decían de qué eran ni cuántas. */
describe('reporte Detallado — filas por cantidad', () => {
  const { ocupante } = require('./comandaReport.service.js')

  it('un paciente se escribe tal cual', () => {
    expect(ocupante({ patient_name: 'Ana', bulk_qty: null })).toBe('Ana')
  })
  it('foráneos de un vale: «N Foráneos»', () => {
    expect(ocupante({ bulk_qty: 4, bulk_concept: 'Foráneos', meal: 'cena' })).toBe('4 Foráneos')
  })
  it('colación sin concepto: «N colaciones»; otra fila por cantidad: «N raciones»', () => {
    expect(ocupante({ bulk_qty: 16, meal: 'colacion_matutina' })).toBe('16 colaciones')
    expect(ocupante({ bulk_qty: 8, meal: 'comida' })).toBe('8 raciones')
  })
  it('una fila normal sin paciente queda en blanco (captura por piso)', () => {
    expect(ocupante({ patient_name: null, bulk_qty: null, bed_number: '5' })).toBe('')
  })

  it('el Excel lo escribe en la columna Paciente', async () => {
    vi.spyOn(repo, 'detailRows').mockResolvedValue([
      { ...FILAS[0], patient_name: null, bulk_qty: 4, bulk_concept: 'Foráneos', vale_folio: 'DEMOE31-V00002' },
    ])
    const { buffer } = await buildReport({ role: 'super_admin', clientIdParam: 1, from: '2026-07-25', to: '2026-07-27', usuario: 'x', template: 'detallado' })
    const ws = await abrir(buffer)
    let celda = null
    ws.eachRow(r => { if (String(r.getCell(1).value).startsWith('2026-')) celda = r.getCell(4).value })
    expect(celda).toBe('4 Foráneos')
  })
})
