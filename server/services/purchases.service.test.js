import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import ExcelJS from 'exceljs'

/* ─────────────────────────────────────────────────────────────────────────
   COMPRAS DE COMEDOR — historial, consumo y los dos reportes que se facturan.

   Dos cosas cuestan caro aquí:
   · El ALCANCE. `scopeOf` es lo único que impide que un admin_empresa baje la
     nómina de otro cliente; la API se puede llamar sin navegador.
   · Los TOTALES del Cierre de Mes, que es el documento que se firma y se cobra
     (subtotal, IVA 16 % y total).

   Ver el patrón createRequire en comandas.service.test.js.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/purchases.repo')
const clientsRepo = require('../repositories/clients.repo')
const svc  = require('./purchases.service.js')

const DETALLE = [
  { id: 1, created_at: '2026-07-25T18:00:00Z', employee_number: 'A100', employee_name: 'Juan Pérez',
    service_name: 'Comida',   price: 45, status: 'approved', client_name: 'Demo Company B' },
  { id: 2, created_at: '2026-07-25T19:00:00Z', employee_number: 'B200', employee_name: 'Ana López',
    service_name: 'Cena',     price: 30, status: 'approved', client_name: 'Demo Company B' },
  { id: 3, created_at: '2026-07-26T14:00:00Z', employee_number: 'A100', employee_name: 'Juan Pérez',
    service_name: 'Comida',   price: 45, status: 'approved', client_name: 'Demo Company B' },
]

// Cierre de Mes: ya viene agrupado por empleado + servicio
const NOMINA = [
  { client_name: 'Demo Company B', employee_number: 'A100', employee_name: 'Juan Pérez', service_name: 'Comida', cantidad: 10, total: 450 },
  { client_name: 'Demo Company B', employee_number: 'A100', employee_name: 'Juan Pérez', service_name: 'Cena',   cantidad: 4,  total: 120 },
  { client_name: 'Demo Company B', employee_number: 'B200', employee_name: 'Ana López',  service_name: 'Comida', cantidad: 6,  total: 270 },
]

beforeEach(() => {
  vi.spyOn(repo, 'history').mockResolvedValue([])
  vi.spyOn(repo, 'detailRows').mockResolvedValue(DETALLE)
  vi.spyOn(repo, 'payrollRows').mockResolvedValue(NOMINA)
  vi.spyOn(repo, 'foraneosRows').mockResolvedValue([])
  vi.spyOn(repo, 'consumoByDayService').mockResolvedValue([])
  vi.spyOn(repo, 'getClientName').mockResolvedValue({ name: 'Demo Company B' })
})
afterEach(() => vi.restoreAllMocks())

async function abrir(buffer) {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  return wb.worksheets[0]
}
const filaCon = (ws, texto) => {
  let out = null
  ws.eachRow(r => { if (!out && String(r.getCell(1).value ?? '').trim() === texto) out = r })
  return out
}
// Busca por el texto de una columna distinta a la primera (el resumen va a la derecha)
const filaConEnCol = (ws, col, texto) => {
  let out = null
  ws.eachRow(r => { if (!out && String(r.getCell(col).value ?? '').trim() === texto) out = r })
  return out
}

// ── Alcance por empresa: lo más sensible del módulo ──────────────────────
describe('alcance por empresa', () => {
  it('un rol que no es super_admin queda clavado a su empresa', () => {
    const user = { role: 'admin_empresa', client_id: 5 }
    expect(svc.scopeOf(user, undefined)).toBe(5)
  })

  /* 🚨 Aunque mande client_id de otra empresa en la query, se ignora. Es el
     escenario de abuso real: la API se llama sin navegador. */
  it('ignora el client_id que mande en la query', () => {
    const user = { role: 'admin_empresa', client_id: 5 }
    expect(svc.scopeOf(user, 99)).toBe(5)
    expect(svc.scopeOf(user, '99')).toBe(5)
  })

  it('lo mismo aplica a adc y scanner', () => {
    for (const role of ['adc', 'scanner', 'comandas'])
      expect(svc.scopeOf({ role, client_id: 5 }, 99), role).toBe(5)
  })

  it('super_admin puede pedir una empresa concreta', () => {
    expect(svc.scopeOf({ role: 'super_admin', client_id: null }, '7')).toBe(7)
  })

  it('super_admin sin filtro ve todas (null)', () => {
    expect(svc.scopeOf({ role: 'super_admin', client_id: null }, undefined)).toBe(null)
  })
})

// ── Día local: lo que decide qué cobros entran en la factura ─────────────
describe('el rango se filtra por el día de la UNIDAD, no del servidor', () => {
  /* 🚨 `created_at` se guarda en UTC. Comparando en UTC, un Cierre de Mes del
     1 al 31 perdía las cenas del 31 y heredaba las del 31 del mes anterior. */
  it('el filtro corre la fecha por el offset de la empresa', () => {
    const { sql, params } = repo.rango({ clientId: 1, from: '2026-07-01', to: '2026-07-31' })

    expect(sql).toContain('DATEADD(HOUR')
    expect(sql).toContain('timezone_offset')
    expect(sql).not.toMatch(/CAST\(\s*p\.created_at\s+AS DATE\s*\)/)
    expect(params).toEqual([1, '2026-07-01', '2026-07-31'])
  })

  // Sin zona configurada, UTC-6 (mismo default que el cobro)
  it('una empresa sin zona configurada cae en -6', () => {
    expect(repo.FECHA_LOCAL).toContain('ISNULL(c.timezone_offset, -6)')
  })

  it('sin fechas no agrega filtro de rango', () => {
    const { sql, params } = repo.rango({ clientId: 3 })
    expect(sql).not.toContain('DATEADD')
    expect(params).toEqual([3])
  })

  it('sin empresa filtra solo por fecha (reporte de todas)', () => {
    const { params } = repo.rango({ clientId: null, from: '2026-07-01' })
    expect(params).toEqual(['2026-07-01'])
  })
})

// ── Historial ────────────────────────────────────────────────────────────
describe('historial', () => {
  /* El nombre guardado en la compra gana sobre el actual: si la empresa se
     renombra, un cobro viejo conserva el nombre con el que se facturó. */
  it('respeta el nombre de empresa que quedó guardado en la compra', async () => {
    repo.history.mockResolvedValue([
      { id: 1, client_name: 'Demo Company B', current_client_name: 'Demo Company B Monterrey' },
    ])
    const [fila] = await svc.listHistory({ clientId: 1 })
    expect(fila.client_name).toBe('Demo Company B')
  })

  it('una fila vieja sin nombre usa el actual', async () => {
    repo.history.mockResolvedValue([
      { id: 1, client_name: null, current_client_name: 'Demo Company B Monterrey' },
    ])
    const [fila] = await svc.listHistory({ clientId: 1 })
    expect(fila.client_name).toBe('Demo Company B Monterrey')
  })

  // El alias auxiliar no debe salir en la respuesta
  it('no expone current_client_name', async () => {
    repo.history.mockResolvedValue([{ id: 1, client_name: 'Demo Company B', current_client_name: 'X' }])
    const [fila] = await svc.listHistory({ clientId: 1 })
    expect(fila).not.toHaveProperty('current_client_name')
  })

  it('pasa los filtros al repositorio', async () => {
    await svc.listHistory({ clientId: 3, from: '2026-07-01', to: '2026-07-31', employee_id: 9 })
    expect(repo.history).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 3, from: '2026-07-01', to: '2026-07-31', employee_id: 9 }))
  })
})

// ── Nombre de la empresa en el encabezado ────────────────────────────────
describe('nombre de la empresa del reporte', () => {
  it('sin filtro dice "Todas"', async () => {
    expect(await svc.resolveCompanyName(null, [])).toBe('Todas')
  })

  it('lo toma de las filas cuando las hay', async () => {
    expect(await svc.resolveCompanyName(1, [{ client_name: 'Demo Company A' }])).toBe('Demo Company A')
    expect(repo.getClientName).not.toHaveBeenCalled()
  })

  // Un reporte vacío filtrado por empresa igual debe decir de quién es
  it('lo busca en la base si el reporte salió vacío', async () => {
    repo.getClientName.mockResolvedValue({ name: 'Demo Company C' })
    expect(await svc.resolveCompanyName(1, [])).toBe('Demo Company C')
  })

  it('si la empresa no existe, un guion', async () => {
    repo.getClientName.mockResolvedValue(null)
    expect(await svc.resolveCompanyName(1, [])).toBe('—')
  })
})

// ── Reporte Desglosado ───────────────────────────────────────────────────
describe('reporte desglosado', () => {
  it('genera el archivo con su nombre', async () => {
    const { filename, buffer } = await svc.buildDetailReport({ clientId: 1 })
    expect(filename).toBe('reporte_detalle.xlsx')
    expect(await abrir(buffer)).toBeTruthy()
  })

  it('agrupa el resumen por servicio con su cantidad y monto', async () => {
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const comida = filaConEnCol(ws, 6, 'Comida')

    expect(comida.getCell(7).value).toBe(2)    // dos cobros de Comida
    expect(comida.getCell(8).value).toBe(90)   // 45 + 45
  })

  it('el total general suma todas las transacciones', async () => {
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const total = filaCon(ws, 'TOTAL')

    expect(total.getCell(7).value).toBe(3)     // 3 cobros
    expect(total.getCell(8).value).toBe(120)   // 45 + 30 + 45
  })

  it('cada transacción sale con su monto', async () => {
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const filas = []
    ws.eachRow(r => filas.push(r))
    const detalle = filas.filter(r => r.getCell(9).value === 'Aprobado')

    expect(detalle).toHaveLength(3)
    expect(detalle[0].getCell(8).value).toBe(45)
  })

  it('un reporte sin cobros no truena y queda en cero', async () => {
    repo.detailRows.mockResolvedValue([])
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const total = filaCon(ws, 'TOTAL')

    expect(total.getCell(7).value).toBe(0)
    expect(total.getCell(8).value).toBe(0)
  })

  /* La hora impresa es la de la unidad. Se formatea en UTC a propósito porque
     `local_created_at` ya viene corrida: con la zona del proceso Node se
     aplicaría el desfase dos veces. */
  it('imprime la hora local, no la UTC del servidor', async () => {
    repo.detailRows.mockResolvedValue([{
      ...DETALLE[0],
      created_at:       new Date('2026-08-01T01:00:00Z'),   // UTC
      local_created_at: new Date('2026-07-31T19:00:00Z'),   // ya corrida a UTC-6
    }])
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const filas = []
    ws.eachRow(r => filas.push(r))
    const detalle = filas.find(r => r.getCell(9).value === 'Aprobado')

    expect(detalle.getCell(2).value).toContain('31/07/2026')
    expect(detalle.getCell(2).value).toContain('19:00')
  })

  it('una fila vieja sin hora local usa created_at', async () => {
    repo.detailRows.mockResolvedValue([{ ...DETALLE[0], local_created_at: undefined }])
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const filas = []
    ws.eachRow(r => filas.push(r))
    expect(filas.find(r => r.getCell(9).value === 'Aprobado')).toBeTruthy()
  })

  it('pide las filas con el rango recibido', async () => {
    await svc.buildDetailReport({ clientId: 3, from: '2026-07-01', to: '2026-07-31' })
    expect(repo.detailRows).toHaveBeenCalledWith({ clientId: 3, from: '2026-07-01', to: '2026-07-31' })
  })
})

// ── Reporte Cierre de Mes: el que se firma y se cobra ────────────────────
describe('cierre de mes', () => {
  it('genera el archivo con su nombre', async () => {
    const { filename, buffer } = await svc.buildPayrollReport({ clientId: 1 })
    expect(filename).toBe('cierre_de_mes.xlsx')
    expect(await abrir(buffer)).toBeTruthy()
  })

  it('el total de raciones suma las cantidades', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    expect(filaCon(ws, 'TOTAL DE DIETAS').getCell(2).value).toBe(20)   // 10 + 4 + 6
  })

  /* 🚨 El bloque financiero es lo que se factura. El IVA es 16 % sobre el
     subtotal y el total es la suma de ambos. */
  it('calcula subtotal, IVA 16 % y total', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    const subtotal = 450 + 120 + 270    // 840

    expect(filaConEnCol(ws, 5, 'SUBTOTAL').getCell(6).value).toBe(subtotal)
    expect(filaConEnCol(ws, 5, 'IVA (16%)').getCell(6).value).toBeCloseTo(subtotal * 0.16, 2)
    expect(filaConEnCol(ws, 5, 'TOTAL').getCell(6).value).toBeCloseTo(subtotal * 1.16, 2)
  })

  it('el IVA es exactamente el 16 %', () => {
    expect(svc.IVA_RATE).toBe(0.16)
  })

  it('cuenta empleados únicos, no renglones', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    // 3 renglones pero 2 empleados (A100 aparece dos veces)
    expect(filaCon(ws, 'Empresa:').getCell(6).value).toBe(2)
  })

  it('lista los servicios del período sin repetir', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    expect(filaCon(ws, 'SERVICIO SOLICITADO').getCell(2).value).toBe('Comida / Cena')
  })

  // Subtotal solo cuando el empleado consumió más de un servicio
  it('pone subtotal al empleado con varios servicios', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    expect(filaConEnCol(ws, 1, 'Subtotal — Juan Pérez')).toBeTruthy()
  })

  it('no pone subtotal al empleado con un solo servicio', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    expect(filaConEnCol(ws, 1, 'Subtotal — Ana López')).toBeNull()
  })

  it('el nombre del empleado solo se repite en su primer renglón', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    const filas = []
    ws.eachRow(r => filas.push(r))
    const conNombre = filas.filter(r => r.getCell(3).value === 'Juan Pérez')
    expect(conNombre).toHaveLength(1)   // aunque tenga 2 servicios
  })

  it('un cierre sin cobros no truena', async () => {
    repo.payrollRows.mockResolvedValue([])
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    expect(filaCon(ws, 'TOTAL DE DIETAS').getCell(2).value).toBe(0)
    expect(filaCon(ws, 'SERVICIO SOLICITADO').getCell(2).value).toBe('—')
  })

  it('lleva las cuatro firmas del documento', async () => {
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    const textos = []
    ws.eachRow(r => r.eachCell({ includeEmpty: false }, c => textos.push(String(c.value ?? ''))))
    for (const firma of ['SOLICITO:', 'AUTORIZO:', 'ÁREA DE NUTRICIÓN', 'SUBDIRECTOR ADMINISTRATIVO'])
      expect(textos, firma).toContain(firma)
  })
})

/* ── CONSUMO ──────────────────────────────────────────────────────────────
   Petición del cliente (sep-2026): el total diario DESGLOSADO por tipo de
   servicio. Las tres vistas —por día, por servicio y el cruce— se derivan de
   UNA consulta, así que lo que se vigila aquí es que no puedan discrepar.  */
describe('consumo', () => {
  // Dos días, tres servicios: Demo Company A en pequeño
  const CRUCE = [
    { dia: '2026-07-26', service_name: 'Comida',            cantidad: 4, total: 180 },
    { dia: '2026-07-26', service_name: 'Desayuno Personal', cantidad: 2, total: 90 },
    { dia: '2026-07-25', service_name: 'Cena',              cantidad: 1, total: 30 },
    { dia: '2026-07-25', service_name: 'Comida',            cantidad: 3, total: 135 },
  ]

  it('cada día trae el desglose por servicio', async () => {
    repo.consumoByDayService.mockResolvedValue(CRUCE)
    const { byDay } = await svc.consumo({ clientId: 1 })

    const d26 = byDay.find(d => d.dia === '2026-07-26')
    /* Cantidad Y monto: la pantalla filtra por servicio y muestra las mismas
       dos columnas de siempre. */
    expect(d26.porServicio).toEqual({
      'Comida':            { cantidad: 4, total: 180 },
      'Desayuno Personal': { cantidad: 2, total: 90 },
    })
    expect(d26.cantidad).toBe(6)
    expect(d26.total).toBe(270)
  })

  /* 🚨 Los servicios salen de los DATOS. El cliente pidió "desayunos, comidas y
     cenas", pero el catálogo es por unidad y Demo Company A tiene más: con columnas
     fijas el resto desaparecería en silencio. */
  it('las columnas son los servicios presentes, ordenados', async () => {
    repo.consumoByDayService.mockResolvedValue(CRUCE)
    const { servicios } = await svc.consumo({ clientId: 1 })
    expect(servicios).toEqual(['Cena', 'Comida', 'Desayuno Personal'])
  })

  // El acumulado del período cruza los dos días
  it('el total por servicio suma todos los días', async () => {
    repo.consumoByDayService.mockResolvedValue(CRUCE)
    const { byService } = await svc.consumo({ clientId: 1 })
    expect(byService.find(s => s.service_name === 'Comida'))
      .toEqual({ service_name: 'Comida', cantidad: 7, total: 315 })
  })

  /* 🔑 Lo que garantiza la derivación desde una sola consulta: el desglose y el
     total del día son el mismo dato. Con dos GROUP BY separados podían diferir
     y nadie lo habría notado. */
  it('el desglose de cada día suma exactamente su total', async () => {
    repo.consumoByDayService.mockResolvedValue(CRUCE)
    const { byDay, byService } = await svc.consumo({ clientId: 1 })

    for (const d of byDay) {
      const svs = Object.values(d.porServicio)
      expect(svs.reduce((a, x) => a + x.cantidad, 0)).toBe(d.cantidad)
      expect(+svs.reduce((a, x) => a + x.total, 0).toFixed(2)).toBe(d.total)
    }

    const porDia = byDay.reduce((n, d) => n + d.cantidad, 0)
    const porSvc = byService.reduce((n, s) => n + s.cantidad, 0)
    expect(porDia).toBe(porSvc)
  })

  /* ⚠️ El CAST(... AS DATE) llega como objeto Date: agrupar por el objeto no
     dedupe, cada fila tendría identidad propia y saldrían días repetidos. */
  it('un día que llega como objeto Date no se duplica', async () => {
    repo.consumoByDayService.mockResolvedValue([
      { dia: new Date('2026-07-25T00:00:00Z'), service_name: 'Comida', cantidad: 2, total: 90 },
      { dia: new Date('2026-07-25T00:00:00Z'), service_name: 'Cena',   cantidad: 1, total: 30 },
    ])
    const { byDay } = await svc.consumo({ clientId: 1 })
    expect(byDay).toHaveLength(1)
    expect(byDay[0].dia).toBe('2026-07-25')
  })

  // Un cobro viejo sin servicio no puede tirar la pantalla
  it('una fila sin servicio se agrupa aparte', async () => {
    repo.consumoByDayService.mockResolvedValue([
      { dia: '2026-07-25', service_name: null, cantidad: 1, total: 0 },
    ])
    const { servicios, byDay } = await svc.consumo({ clientId: 1 })
    expect(servicios).toEqual(['Sin servicio'])
    expect(byDay[0].porServicio).toEqual({ 'Sin servicio': { cantidad: 1, total: 0 } })
  })

  it('sin consumo devuelve las tres vistas vacías', async () => {
    const r = await svc.consumo({ clientId: 1 })
    expect(r).toEqual({ servicios: [], byDay: [], byService: [] })
  })

  it('pasa el filtro tal cual', async () => {
    const filtros = { clientId: 3, from: '2026-07-01', to: '2026-07-31' }
    await svc.consumo(filtros)
    expect(repo.consumoByDayService).toHaveBeenCalledWith(filtros)
  })
})

/* ── EXCEDENTES EN LOS ENTREGABLES ────────────────────────────────────────
   Un cobro capturado sin conexión pudo rebasar el límite del empleado. La
   decisión de Finanzas fue registrarlo para que el cliente decida si lo paga
   — y eso solo funciona si lo VE. Sumado en silencio con los normales, la
   decisión no existe.

   🚨 Y al revés: mientras no haya excedentes, el reporte tiene que salir
   IDÉNTICO al que Demo Company A ya recibe y firma en producción.               */
describe('cobros excedentes en los reportes', () => {
  const CON_EXCEDENTE = [
    ...DETALLE,
    { id: 4, created_at: '2026-07-26T15:00:00Z', employee_number: 'A100', employee_name: 'Juan Pérez',
      service_name: 'Comida', price: 45, status: 'approved', client_name: 'Demo Company B', over_limit: 1 },
  ]

  // ── Desglosado ──
  it('sin excedentes el desglosado no menciona ninguno', async () => {
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    let hay = false
    ws.eachRow(r => r.eachCell(c => { if (/excedente/i.test(String(c.value ?? ''))) hay = true }))
    expect(hay).toBe(false)
  })

  it('la transacción excedente se identifica en su renglón', async () => {
    repo.detailRows.mockResolvedValue(CON_EXCEDENTE)
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    const estados = []
    ws.eachRow(r => { const v = String(r.getCell(9).value ?? ''); if (v.startsWith('Aprobado')) estados.push(v) })

    expect(estados).toHaveLength(4)
    expect(estados.filter(v => /Excedente/.test(v))).toHaveLength(1)
  })

  // Cuántos y cuánto: es la cifra que el cliente objeta o acepta
  it('el resumen dice cuántos excedentes y por cuánto', async () => {
    repo.detailRows.mockResolvedValue(CON_EXCEDENTE)
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    let fila = null
    ws.eachRow(r => { if (!fila && /De los cuales/i.test(String(r.getCell(6).value ?? ''))) fila = r })

    expect(fila).toBeTruthy()
    expect(fila.getCell(7).value).toBe(1)
    expect(fila.getCell(8).value).toBe(45)
  })

  // Se identifica, pero se factura: el total general lo sigue incluyendo
  it('el excedente sí entra en el total', async () => {
    repo.detailRows.mockResolvedValue(CON_EXCEDENTE)
    const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
    expect(filaCon(ws, 'TOTAL').getCell(8).value).toBe(165)   // 120 + 45
  })

  // ── Cierre de Mes ──
  /* Va en su PROPIO renglón. Sumarlo con los normales del mismo empleado y
     servicio lo facturaría sin que nadie pudiera objetarlo. */
  it('el cierre de mes le da renglón propio con nombre distinto', async () => {
    repo.payrollRows.mockResolvedValue([
      ...NOMINA,
      { client_name: 'Demo Company B', employee_number: 'A100', employee_name: 'Juan Pérez',
        service_name: 'Comida', cantidad: 2, total: 90, over_limit: 1 },
    ])
    const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
    let hay = false
    ws.eachRow(r => r.eachCell(c => { if (/Comida — Excedente/i.test(String(c.value ?? ''))) hay = true }))
    expect(hay).toBe(true)
  })
})

/* ── DETALLE POR COLABORADOR ──────────────────────────────────────────────
   Quién consumió qué. Es la vista que Demo Company A tenía en el sistema anterior y
   pidió de vuelta (sep-2026).

   🚨 Lo que se vigila es el CANDADO: esconder la tabla en React no impide
   llamar al endpoint, así que la bandera se revisa aquí.                    */
describe('detalle por colaborador', () => {
  const OPERADOR = { role: 'super_admin' }
  const GESTOR = { role: 'admin_empresa', client_id: 1 }
  const FILAS = [{ employee_number: 'A100', employee_name: 'Juan Pérez',
                   service_name: 'Comida', price: 45, cantidad: 2, subtotal: 90 }]

  beforeEach(() => {
    vi.spyOn(clientsRepo, 'getById').mockResolvedValue({ id: 1, shows_employee_detail: 1 })
    vi.spyOn(repo, 'detalleRows').mockResolvedValue(FILAS)
    vi.spyOn(repo, 'detalleCount').mockResolvedValue({ total: 1 })
  })

  it('con la bandera encendida devuelve las filas', async () => {
    const r = await svc.consumoDetalle(GESTOR, { clientId: 1 })
    expect(r.rows).toEqual(FILAS)
    expect(r.total).toBe(1)
  })

  /* 🚨 El gestor de una unidad sin la bandera no puede sacar el dato llamando
     al endpoint a mano. */
  it('sin la bandera, el gestor recibe 403', async () => {
    clientsRepo.getById.mockResolvedValue({ id: 1, shows_employee_detail: 0 })
    await expect(svc.consumoDetalle(GESTOR, { clientId: 1 }))
      .rejects.toMatchObject({ status: 403 })
  })

  // super_admin opera todas las unidades: la bandera es para el cliente
  it('super_admin lo ve aunque la unidad no lo tenga', async () => {
    clientsRepo.getById.mockResolvedValue({ id: 1, shows_employee_detail: 0 })
    await expect(svc.consumoDetalle(OPERADOR, { clientId: 1 })).resolves.toBeTruthy()
    expect(clientsRepo.getById).not.toHaveBeenCalled()
  })

  it('una unidad que no existe no abre la puerta', async () => {
    clientsRepo.getById.mockResolvedValue(null)
    await expect(svc.consumoDetalle(GESTOR, { clientId: 99 }))
      .rejects.toMatchObject({ status: 403 })
  })

  /* Una página fuera de rango devolvería vacío y parecería que no hay datos:
     se acota a la última. Mismo criterio que el historial de comandas. */
  it('una página fuera de rango se acota a la última', async () => {
    repo.detalleCount.mockResolvedValue({ total: repo.DETALLE_PAGE + 5 })   // 2 páginas
    const r = await svc.consumoDetalle(OPERADOR, { clientId: 1, page: 99 })
    expect(r.page).toBe(2)
    expect(r.pages).toBe(2)
  })

  it.each([[0], [-3], ['x'], [undefined]])('una página inválida (%s) cae en la 1', async (page) => {
    expect((await svc.consumoDetalle(OPERADOR, { clientId: 1, page })).page).toBe(1)
  })

  it('sin registros devuelve una página vacía, no un error', async () => {
    repo.detalleCount.mockResolvedValue({ total: 0 })
    repo.detalleRows.mockResolvedValue([])
    expect(await svc.consumoDetalle(OPERADOR, { clientId: 1 }))
      .toMatchObject({ rows: [], total: 0, page: 1, pages: 1 })
  })

  // El offset se calcula de la página YA acotada, no de la que llegó
  it('pide el bloque de la página resuelta', async () => {
    repo.detalleCount.mockResolvedValue({ total: repo.DETALLE_PAGE * 4 })
    await svc.consumoDetalle(OPERADOR, { clientId: 1, page: 3 })
    expect(repo.detalleRows).toHaveBeenCalledWith({ clientId: 1, page: 3 }, repo.DETALLE_PAGE * 2)
  })
})

/* ── VALES DE FORÁNEOS en los reportes de COMEDOR ─────────────────────────
   Los foráneos se cobran por comedor: entran al Desglosado y al Cierre de Mes aunque vivan en
   `comandas`. Y con cero foráneos los dos reportes salen idénticos (lo cubren las pruebas de
   arriba, que corren con `foraneosRows` vacío). */
describe('vales de foráneos en los reportes de comedor', () => {
  // Una fila por CARGO, como la entrega purchases.repo.foraneosRows
  const FORANEOS = [
    { comanda_id: 888, created_at: '2026-07-25T20:30:00Z', local_created_at: '2026-07-25T14:30:00Z',
      client_name: 'Demo Company B', vale_folio: 'DEMOE31-V00013', service_name: 'Comida', service_price: 45, qty: 3 },
    { comanda_id: 889, created_at: '2026-07-26T15:00:00Z', local_created_at: '2026-07-26T09:00:00Z',
      client_name: 'Demo Company B', vale_folio: 'DEMOE31-V00014', service_name: 'Cena',   service_price: 30, qty: 2 },
  ]
  beforeEach(() => { repo.foraneosRows.mockResolvedValue(FORANEOS) })

  describe('Desglosado', () => {
    it('pide los foráneos con el mismo alcance y rango que los cobros', async () => {
      await svc.buildDetailReport({ clientId: 1, from: '2026-07-01', to: '2026-07-31' })
      expect(repo.foraneosRows).toHaveBeenCalledWith({ clientId: 1, from: '2026-07-01', to: '2026-07-31' })
    })

    it('🚨 el resumen se agrupa por NOMBRE de servicio: «Comida» del Scanner y del vale suman en un renglón', async () => {
      const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
      const comida = filaConEnCol(ws, 6, 'Comida')
      expect(comida.getCell(7).value).toBe(2 + 3)           // 2 cobros + 3 raciones del vale
      expect(comida.getCell(8).value).toBe(90 + 135)        // 2×45 + 3×45
      const cena = filaConEnCol(ws, 6, 'Cena')
      expect(cena.getCell(7).value).toBe(1 + 2)
      expect(cena.getCell(8).value).toBe(30 + 60)
    })

    it('el total suma cantidades e importes, y cuenta registros (no raciones)', async () => {
      const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
      const total = filaCon(ws, 'TOTAL')
      expect(total.getCell(7).value).toBe(3 + 5)            // 3 cobros + 5 raciones
      expect(total.getCell(8).value).toBe(120 + 135 + 60)
      expect(filaCon(ws, 'Empresa:').getCell(8).value).toBe(5)   // 3 cobros + 2 renglones de foráneos
    })

    it('la fila de un foráneo lleva su cantidad, su importe, su folio y su marca', async () => {
      const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
      const filas = []
      ws.eachRow(r => filas.push(r))
      const f = filas.find(r => r.getCell(1).value === 'F888')
      expect(f.getCell(4).value).toBe('—')
      expect(f.getCell(5).value).toBe('Foráneos · DEMOE31-V00013')
      expect(f.getCell(7).value).toBe(3)
      expect(f.getCell(8).value).toBe(135)
      expect(f.getCell(9).value).toBe('Aprobado · Vale foráneos')
    })

    it('un vale sin servicio asignado sale como «Sin servicio asignar» en $0, no desaparece', async () => {
      repo.foraneosRows.mockResolvedValue([
        { comanda_id: 7, created_at: '2026-07-25T12:00:00Z', client_name: 'Demo Company B', vale_folio: 'V1',
          service_name: null, service_price: null, qty: 4 },
      ])
      const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
      const sin = filaConEnCol(ws, 6, 'Sin servicio asignar')
      expect(sin.getCell(7).value).toBe(4)
      expect(sin.getCell(8).value).toBe(0)
    })

    it('🚨 la columna Estado crece para que «Aprobado · Vale foráneos» no salga cortado; sin foráneos mide 12 como siempre', async () => {
      const ancho = async () => (await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)).getColumn(9).width
      expect(await ancho()).toBeGreaterThanOrEqual('Aprobado · Vale foráneos'.length)
      repo.foraneosRows.mockResolvedValue([])
      expect(await ancho()).toBe(12)
    })

    it('solo con foráneos (sin cobros del Scanner) también genera el reporte', async () => {
      repo.detailRows.mockResolvedValue([])
      const ws = await abrir((await svc.buildDetailReport({ clientId: 1 })).buffer)
      expect(filaCon(ws, 'TOTAL').getCell(7).value).toBe(5)
    })
  })

  describe('Cierre de Mes', () => {
    it('los foráneos van en un bloque propio, por servicio y sin número de empleado', async () => {
      const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
      const filas = []
      ws.eachRow(r => filas.push(r))
      const bloque = filas.filter(r => r.getCell(3).value === 'Foráneos (vales)')
      expect(bloque).toHaveLength(1)                         // el nombre solo en su primer renglón
      expect(bloque[0].getCell(2).value).toBe('—')
      expect(filaConEnCol(ws, 1, 'Subtotal — Foráneos (vales)')).toBeTruthy()   // tiene 2 servicios
    })

    it('🚨 suman a las raciones, al subtotal y al IVA (es lo que se factura)', async () => {
      const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
      const subtotal = 840 + 3 * 45 + 2 * 30                 // 840 + 135 + 60 = 1035
      expect(filaCon(ws, 'TOTAL DE DIETAS').getCell(2).value).toBe(20 + 5)
      expect(filaConEnCol(ws, 5, 'SUBTOTAL').getCell(6).value).toBe(subtotal)
      expect(filaConEnCol(ws, 5, 'IVA (16%)').getCell(6).value).toBeCloseTo(subtotal * 0.16, 2)
      expect(filaConEnCol(ws, 5, 'TOTAL').getCell(6).value).toBeCloseTo(subtotal * 1.16, 2)
    })

    it('los foráneos NO cuentan como empleados', async () => {
      const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
      expect(filaCon(ws, 'Empresa:').getCell(6).value).toBe(2)
    })

    it('agrupa por servicio: varias comandas del mismo servicio sumadas en un renglón', async () => {
      repo.foraneosRows.mockResolvedValue([
        { comanda_id: 1, client_name: 'Demo Company B', service_name: 'Comida', service_price: 45, qty: 3 },
        { comanda_id: 2, client_name: 'Demo Company B', service_name: 'Comida', service_price: 45, qty: 2 },
      ])
      const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
      const filas = []
      ws.eachRow(r => filas.push(r))
      const f = filas.find(r => r.getCell(3).value === 'Foráneos (vales)')
      expect(f.getCell(5).value).toBe(5)
      expect(f.getCell(6).value).toBe(225)
      expect(filaConEnCol(ws, 1, 'Subtotal — Foráneos (vales)')).toBeNull()    // un solo servicio
    })

    it('un cierre solo con foráneos tampoco truena', async () => {
      repo.payrollRows.mockResolvedValue([])
      const ws = await abrir((await svc.buildPayrollReport({ clientId: 1 })).buffer)
      expect(filaCon(ws, 'TOTAL DE DIETAS').getCell(2).value).toBe(5)
    })
  })
})
