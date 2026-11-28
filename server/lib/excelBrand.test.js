import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { BRANDS as BRANDS_CLIENTE, logoDeCliente } from '../../client/src/config/brands.js'

/* ─────────────────────────────────────────────────────────────────────────
   IDENTIDAD DE MARCA EN LOS EXCEL.

   El encabezado decía cosas distintas en cada reporte y los colores estaban
   escritos 5 veces en 3 servicios. Ahora hay una sola definición.

   ⚠️ El logo se lee de client/public/: si alguien lo mueve o lo renombra, el
   reporte sale SIN logo y nadie se entera hasta que el cliente lo recibe.
   Por eso la primera prueba mira el archivo real.
───────────────────────────────────────────────────────────────────────── */
const require = createRequire(import.meta.url)
const ExcelJS = require('exceljs')
const marca = require('./excelBrand.js')

/* ─────────────────────────────────────────────────────────────────────────
   🚨 EL LOGO SALÍA DESPLAZADO HACIA ARRIBA.

   exceljs escala la fila como `alto × 10000` (anchor.js → rowHeight) pero el
   archivo se escribe en EMU, donde un punto son 12700. Anclando por FRACCIÓN
   de celda, esa fracción se interpretaba contra una escala 1.27× menor y el
   logo quedaba por encima del centro. Se ancla con EMU nativos.
───────────────────────────────────────────────────────────────────────── */
describe('anclaje del logo', () => {
  const ancla = (o) => marca.anclaLogo(o)

  it('usa desplazamientos NATIVOS, no fracción de celda', () => {
    expect(ancla()).toHaveProperty('tl.nativeRowOff')
    expect(ancla().tl.row).toBeUndefined()
  })

  // Centrado = mismo aire arriba que abajo, medido en EMU.
  it('centra el logo en la fila', () => {
    const filaEmu = marca.ALTO_FILA_1 * marca.EMU_POR_PT
    const logoEmu = marca.ALTO_LOGO * marca.EMU_POR_PX
    expect(ancla().tl.nativeRowOff).toBe(Math.round((filaEmu - logoEmu) / 2))
  })

  it('el logo cabe en la fila', () => {
    expect(marca.ALTO_LOGO * marca.EMU_POR_PX)
      .toBeLessThan(marca.ALTO_FILA_1 * marca.EMU_POR_PT)
  })

  /* 🚨 No basta con que quepa: con poco margen el logo se ve ENCIMADO en la
     línea de acento que separa el bloque blanco de la barra de color. Se pide
     un aire mínimo de 12 puntos arriba y abajo — se detectó viendo el
     entregable real, no calculándolo. */
  it('deja aire suficiente para no encimarse en la línea', () => {
    const puntos = ancla().tl.nativeRowOff / marca.EMU_POR_PT
    expect(puntos).toBeGreaterThanOrEqual(12)
  })

  // Un logo más alto que la fila daría un desplazamiento negativo.
  it('nunca desplaza en negativo', () => {
    expect(ancla({ altoLogoPx: 999 }).tl.nativeRowOff).toBe(0)
  })

  it('respeta el ratio para no deformar', () => {
    expect(ancla({ ratio: 3.55 }).ext.width).toBe(Math.round(marca.ALTO_LOGO * 3.55))
    expect(ancla({ ratio: 1 }).ext.width).toBe(marca.ALTO_LOGO)
  })

  it('todas las marcas comparten la misma altura', () => {
    for (const b of Object.values(marca.BRANDS))
      expect(ancla({ ratio: b.ratio }).ext.height).toBe(marca.ALTO_LOGO)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   🚨 LA FILA DEL LOGO VA EN BLANCO Y CON EL TEXTO AL LADO.

   Se descubrió viendo el entregable real: el logo de Demo Company C es una PLACA con
   fondo propio (escudo sobre azul) y sobre la barra de color se veía como una
   calcomanía. Y la fila va combinada a lo ancho —en Facturación son ~35
   columnas—, así que el texto centrado quedaba a media hoja, lejos del logo.
───────────────────────────────────────────────────────────────────────── */
describe('encabezado: logo y razón social', () => {
  const fila1 = (brand) => {
    const ws = new ExcelJS.Workbook().addWorksheet('t')
    marca.encabezado(ws, { cols: 35, titulo: 'X', cliente: 'Demo Company C', brand })
    return ws.getCell(1, 1)
  }

  it.each(Object.keys(marca.BRANDS))('en "%s" la fila del logo NO lleva relleno', (b) => {
    expect(fila1(b).fill).toBeUndefined()
  })

  it.each(Object.keys(marca.BRANDS))('en "%s" el texto va a la izquierda, no centrado', (b) => {
    expect(fila1(b).alignment.horizontal).toBe('left')
  })

  // La sangría deja libre el ancho del logo: un logo ancho necesita más.
  it('la sangría crece con el ancho del logo', () => {
    const anchoDe = k => marca.BRANDS[k].ratio
    const [ancho, angosto] = Object.keys(marca.BRANDS).sort((a, b) => anchoDe(b) - anchoDe(a))
    expect(fila1(ancho).alignment.indent).toBeGreaterThan(fila1(angosto).alignment.indent)
  })

  // Sin relleno, el texto blanco sería invisible.
  it.each(Object.keys(marca.BRANDS))('en "%s" el texto usa el color de la marca', (b) => {
    expect(fila1(b).font.color.argb).toBe(marca.BRANDS[b].titulo)
    expect(fila1(b).font.color.argb).not.toBe('FFFFFF')
  })
})

describe('pie de trazabilidad', () => {
  const hoja = () => new ExcelJS.Workbook().addWorksheet('x')

  it('nombra a quien lo generó', () => {
    const ws = hoja()
    const r = marca.pie(ws, { cols: 4, usuario: 'Pedro Santiago', brand: 'demo-c' })
    expect(String(ws.getCell(r.number, 1).value)).toContain('Pedro Santiago')
  })

  // Sin usuario no se inventa un pie vacío.
  it('sin usuario no agrega nada', () => {
    expect(marca.pie(hoja(), { cols: 4, usuario: null, brand: 'operador' })).toBeNull()
  })
})

describe('logos de las marcas', () => {
  it.each(Object.keys(marca.BRANDS))('el archivo de "%s" existe donde el servidor lo espera', (key) => {
    const ruta = marca.BRANDS[key].logo
    expect(existsSync(ruta), `no está ${ruta}`).toBe(true)
  })

  it.each(Object.keys(marca.BRANDS))('el logo de "%s" se lee como PNG con contenido', (key) => {
    const b = marca.logoBuffer(key)
    expect(b).toBeTruthy()
    expect(b.length).toBeGreaterThan(1000)
    expect(b.slice(1, 4).toString()).toBe('PNG')
  })

  // Una marca desconocida no debe romper el reporte: cae en la del operador.
  it('una marca inexistente cae en la del operador', () => {
    expect(marca.brandOf('inventada')).toBe(marca.BRANDS.operador)
    expect(marca.brandOf(undefined)).toBe(marca.BRANDS.operador)
  })
})

describe('encabezado', () => {
  const armar = async (opts) => {
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('X')
    const fila = marca.encabezado(ws, { cols: 6, ...opts })
    return { wb, ws, fila }
  }

  it('pone a OPERADOR arriba y al cliente debajo', async () => {
    const { ws } = await armar({ cliente: 'Hospital Demo C', titulo: 'Cierre' })
    expect(ws.getCell(1, 1).value).toBe(marca.RAZON_SOCIAL)
    expect(ws.getCell(2, 1).value).toBe('HOSPITAL DEMO C')
    expect(ws.getCell(3, 1).value).toBe('CIERRE')
  })

  /* La paleta se comprueba en la fila del CLIENTE: la fila 1 quedó en blanco
     para que el logo no se vea como una calcomanía sobre la barra de color. */
  it('sin marca usa la paleta del operador', async () => {
    const { ws } = await armar({ cliente: 'X', titulo: 'Y' })
    expect(ws.getCell(2, 1).fill.fgColor.argb).toBe(marca.ORANGE)
    expect(ws.getCell(1, 1).font.color.argb).toBe(marca.NAVY)
  })

  /* 🚨 Demo Company C usa SU paleta, sacada de su conciliación real: así el
     entregable se lee como suyo y no como un reporte ajeno. */
  it('con la marca del cliente usa SU paleta, no la del operador', async () => {
    const { ws } = await armar({ cliente: 'Demo Company C', titulo: 'Y', brand: 'demo-c' })
    const sj = marca.BRANDS['demo-c']
    expect(ws.getCell(2, 1).fill.fgColor.argb).toBe(sj.cliente)
    expect(ws.getCell(1, 1).font.color.argb).toBe(sj.titulo)
    expect(ws.getCell(2, 1).fill.fgColor.argb).not.toBe(marca.ORANGE)
  })

  // el operador firma el documento aunque el logo sea del cliente: es quien presta
  // el servicio y quien factura.
  it('la razón social sigue siendo la del operador con cualquier marca', async () => {
    const { ws } = await armar({ cliente: 'Demo Company C', titulo: 'Y', brand: 'demo-c' })
    expect(ws.getCell(1, 1).value).toBe(marca.RAZON_SOCIAL)
  })

  it('incrusta el logo una sola vez', async () => {
    const { ws } = await armar({ cliente: 'X', titulo: 'Y' })
    expect(ws.getImages()).toHaveLength(1)
  })

  it('sin rango lo dice, en vez de mostrar dos guiones sueltos', async () => {
    const { ws } = await armar({ cliente: 'X', titulo: 'Y' })
    expect(ws.getCell(4, 1).value).toBe('Período: todo el histórico')
  })

  it('devuelve la primera fila libre para que el reporte siga ahí', async () => {
    const { ws, fila } = await armar({ cliente: 'X', titulo: 'Y' })
    expect(fila).toBe(6)
    expect(ws.addRow(['dato']).number).toBe(fila)
  })

  // El Excel tiene que abrir: una imagen mal anclada lo corrompe en silencio.
  it('el archivo generado se puede volver a leer', async () => {
    const { wb, ws } = await armar({ cliente: 'Demo Company C', titulo: 'Cierre', from: '2026-08-01', to: '2026-08-31' })
    ws.addRow(['Desayuno', 411])
    const buffer = await wb.xlsx.writeBuffer()
    const wb2 = new ExcelJS.Workbook()
    await wb2.xlsx.load(buffer)
    const ws2 = wb2.getWorksheet('X')
    expect(ws2.getCell(1, 1).value).toBe(marca.RAZON_SOCIAL)
    expect(ws2.getImages()).toHaveLength(1)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   PRIMITIVAS DE TABLA.

   Eran el 80% del armado de cada reporte, reescritas una y otra vez. Lo que
   se fija aquí es el CONTRATO: alineación y formato por columna, filas
   alternas y fila de total — porque un reporte que se ve mal se entrega igual.
───────────────────────────────────────────────────────────────────────── */
describe('tabla', () => {
  const hoja = () => new ExcelJS.Workbook().addWorksheet('T')

  it('pone encabezado, filas y total en orden', () => {
    const ws = hoja()
    marca.tabla(ws, {
      headers: ['Día', 'Pedidos'],
      filas: [['lun', 3], ['mar', 5]],
      total: ['TOTAL', 8],
    })
    expect(ws.getCell(1, 1).value).toBe('Día')
    expect(ws.getCell(2, 1).value).toBe('lun')
    expect(ws.getCell(3, 1).value).toBe('mar')
    expect(ws.getCell(4, 2).value).toBe(8)
  })

  it('el total es opcional', () => {
    const ws = hoja()
    marca.tabla(ws, { headers: ['A'], filas: [['x'], ['y']] })
    expect(ws.rowCount).toBe(3)
  })

  it('aplica el formato de moneda por columna', () => {
    const ws = hoja()
    marca.tabla(ws, {
      headers: ['Producto', 'Total'],
      formatos: [null, '"$"#,##0.00'],
      filas: [['Café', 45.5]],
    })
    expect(ws.getCell(2, 2).numFmt).toBe('"$"#,##0.00')
    expect(ws.getCell(2, 1).numFmt).toBeUndefined()
  })

  it('alterna el fondo de las filas', () => {
    const ws = hoja()
    marca.tabla(ws, { headers: ['A'], filas: [['1'], ['2'], ['3']] })
    const bg = r => ws.getCell(r, 1).fill.fgColor.argb
    expect(bg(2)).not.toBe(bg(3))
    expect(bg(2)).toBe(bg(4))
  })

  it('respeta la paleta del cliente', () => {
    const ws = hoja()
    marca.tabla(ws, { headers: ['A'], filas: [['1']], brand: 'demo-c' })
    expect(ws.getCell(1, 1).fill.fgColor.argb).toBe(marca.BRANDS['demo-c'].seccion)
  })

  it('resalta solo las columnas del total marcadas con acento', () => {
    const ws = hoja()
    marca.tabla(ws, {
      headers: ['A', 'B'], filas: [['1', 2]], total: ['TOTAL', 2], acento: [1],
    })
    const b = marca.brandOf()
    expect(ws.getCell(3, 1).fill.fgColor.argb).toBe(b.seccion)
    expect(ws.getCell(3, 2).fill.fgColor.argb).toBe(b.acento)
  })

  it('una tabla vacía no truena ni deja filas fantasma', () => {
    const ws = hoja()
    marca.tabla(ws, { headers: ['A', 'B'], filas: [] })
    expect(ws.rowCount).toBe(1)
  })
})

describe('crearSh', () => {
  it('conserva los defaults que cada reporte tenía', () => {
    const ws = new ExcelJS.Workbook().addWorksheet('T')
    const sh = marca.crearSh(undefined, { size: 8, align: 'center' })
    const c = ws.getCell(1, 1)
    sh(c, marca.GRAY1)
    expect(c.font.size).toBe(8)
    expect(c.alignment.horizontal).toBe('center')
    expect(c.font.name).toBe('Arial')
  })

  it('sin fondo no inventa relleno', () => {
    const ws = new ExcelJS.Workbook().addWorksheet('T')
    const c = ws.getCell(1, 1)
    marca.crearSh()(c, null, true)
    expect(c.fill).toBeUndefined()
    expect(c.font.bold).toBe(true)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   CABLEADO: shared/reportBrands.json lo leen los DOS lados.

   El servidor lo usa para incrustar el logo en el Excel y el cliente para
   pintarlo en la barra superior. Si divergen, el reporte y la pantalla
   muestran identidades distintas de la misma unidad.
───────────────────────────────────────────────────────────────────────── */
describe('cableado con el front', () => {
  it('las dos partes ven las mismas marcas', () => {
    expect(Object.keys(marca.BRANDS).sort()).toEqual(Object.keys(BRANDS_CLIENTE).sort())
  })

  it('la paleta es la misma en ambos lados', () => {
    for (const key of Object.keys(BRANDS_CLIENTE)) {
      const s = marca.BRANDS[key], c = BRANDS_CLIENTE[key]
      expect([s.titulo, s.cliente, s.acento, s.seccion, s.suave])
        .toEqual([c.titulo, c.cliente, c.acento, c.seccion, c.suave])
    }
  })

  /* 🚨 El `logo` del JSON es la RUTA PÚBLICA: el navegador la pide tal cual y
     el servidor la resuelve contra client/public. Si el archivo se mueve, la
     barra muestra una imagen rota Y el Excel sale sin logo. */
  it('la ruta pública del logo apunta a un archivo real', () => {
    for (const [key, b] of Object.entries(BRANDS_CLIENTE)) {
      expect(b.logo.startsWith('/'), `"${key}" debe ser ruta pública`).toBe(true)
      expect(existsSync(marca.BRANDS[key].logo), `falta ${marca.BRANDS[key].logo}`).toBe(true)
    }
  })

  it('operador no pone logo de cliente en la barra; demo-c sí', () => {
    expect(logoDeCliente('operador')).toBeNull()
    expect(logoDeCliente('demo-c')).toBe('/logos/demo-c.png')
  })

  // Una unidad sin marca configurada (o con una borrada) no debe romper la barra.
  it('una marca desconocida no pone logo', () => {
    expect(logoDeCliente('inventada')).toBeNull()
    expect(logoDeCliente(undefined)).toBeNull()
  })
})
