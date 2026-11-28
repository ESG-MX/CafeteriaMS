import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   FECHAS EN SQL.

   Azure SQL corre en UTC y las unidades están en UTC-6: cualquier consulta que
   agrupe o filtre por día tiene que correr el timestamp por el offset de la
   empresa. Cuando no se hace, el "día" termina a las 18:00 locales.

   Ese error apareció SEIS veces en módulos distintos (cobro, comandas, compras,
   ventas, dashboard, bitácora), cada uno escrito por separado. Por eso aquí hay
   dos cosas: los helpers, y un BARRIDO del código que falla si alguien vuelve a
   escribir un CAST crudo. El helper no obliga a nadie; el barrido sí avisa.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { diaLocal, horaLocal, hoyLocal, joinCliente, momentoCobro, TZ_DEFAULT } = require('./sqlDates.js')

describe('helpers', () => {
  it('el día corre la columna por el offset de la empresa', () => {
    expect(diaLocal('p.created_at'))
      .toBe('CAST(DATEADD(HOUR, ISNULL(c.timezone_offset, -6), p.created_at) AS DATE)')
  })

  it('una empresa sin zona configurada cae en UTC-6', () => {
    expect(TZ_DEFAULT).toBe(-6)
    expect(diaLocal('o.created_at')).toContain('ISNULL(c.timezone_offset, -6)')
  })

  it('acepta otro alias cuando la consulta ya usa "c" para otra cosa', () => {
    expect(diaLocal('p.created_at', 'cli')).toContain('ISNULL(cli.timezone_offset, -6)')
    expect(joinCliente('p', 'cli')).toBe('LEFT JOIN clients cli ON p.client_id = cli.id')
  })

  it('la hora local no trunca a día (sirve para YEAR/MONTH y para imprimir)', () => {
    expect(horaLocal('p.created_at')).not.toContain('AS DATE')
    expect(horaLocal('p.created_at')).toContain('DATEADD(HOUR')
  })

  it('"hoy" se calcula con el mismo offset que la columna', () => {
    expect(hoyLocal()).toBe(diaLocal('GETDATE()'))
  })

  it('el JOIN enlaza por client_id', () => {
    expect(joinCliente('o')).toBe('LEFT JOIN clients c ON o.client_id = c.id')
  })
})

/* ── Barrido del código ──────────────────────────────────────────────────
   Busca comparaciones por día sin corrección de zona. Es de texto, así que no
   es infalible, pero cubre la forma exacta en que apareció el error las seis
   veces. Si una consulta nueva la necesita, va a la lista de excepciones CON
   su razón — obligar a escribirla ahí es el punto. */

const RAIZ = join(import.meta.dirname, '..')

// Excepciones justificadas. La razón es obligatoria: si no se puede explicar,
// probablemente sea un error.
const PERMITIDO = [
  ['db.js', 'Backfill de una sola vez de service_date; ya corrió y no se repite'],
]

function archivosJs(dir, acc = []) {
  for (const nombre of readdirSync(dir)) {
    if (nombre === 'node_modules' || nombre.startsWith('.')) continue
    const ruta = join(dir, nombre)
    if (statSync(ruta).isDirectory()) archivosJs(ruta, acc)
    else if (nombre.endsWith('.js') && !nombre.endsWith('.test.js')) acc.push(ruta)
  }
  return acc
}

// CAST(<algo>.created_at AS DATE) sin un DATEADD que lo envuelva
const CAST_CRUDO = /CAST\(\s*(?:\w+\.)?created_at\s+AS\s+DATE\s*\)/gi
// GETDATE() truncado a día: es "hoy" del servidor, no de la unidad
const HOY_UTC    = /CAST\(\s*GETDATE\(\)\s+AS\s+DATE\s*\)/gi

const buscar = (regex) => {
  const hallazgos = []
  for (const ruta of archivosJs(RAIZ)) {
    const rel = relative(RAIZ, ruta).replace(/\\/g, '/')
    if (PERMITIDO.some(([p]) => rel.endsWith(p))) continue
    readFileSync(ruta, 'utf8').split('\n').forEach((linea, i) => {
      if (new RegExp(regex.source, 'i').test(linea)) hallazgos.push(`${rel}:${i + 1}  ${linea.trim()}`)
    })
  }
  return hallazgos
}

describe('ninguna consulta compara por día en UTC', () => {
  it('no hay CAST(created_at AS DATE) crudo', () => {
    const hallazgos = buscar(CAST_CRUDO)
    expect(hallazgos, `Usa diaLocal() de lib/sqlDates.js:\n${hallazgos.join('\n')}`).toEqual([])
  })

  it('no hay CAST(GETDATE() AS DATE) — el "hoy" del servidor no es el de la unidad', () => {
    const hallazgos = buscar(HOY_UTC)
    expect(hallazgos, `Usa hoyLocal() o resuelve el día en el servicio:\n${hallazgos.join('\n')}`).toEqual([])
  })

  /* El default estaba escrito a mano en 14 lugares y había CUATRO copias de
     todayInTz. Que JS y SQL respondan distinto para la misma unidad es
     invisible hasta que un total no cuadra. */
  it('el default de zona solo se escribe en lib/dates.js', () => {
    const hallazgos = []
    for (const ruta of archivosJs(RAIZ)) {
      const rel = relative(RAIZ, ruta).replace(/\\/g, '/')
      if (rel.endsWith('lib/dates.js')) continue
      readFileSync(ruta, 'utf8').split('\n').forEach((linea, i) => {
        if (/\?\?\s*-6\b|,\s*-6\s*\)/.test(linea)) hallazgos.push(`${rel}:${i + 1}  ${linea.trim()}`)
      })
    }
    expect(hallazgos, `Usa TZ_DEFAULT de lib/dates.js:\n${hallazgos.join('\n')}`).toEqual([])
  })

  it('todayInTz se define una sola vez', () => {
    const definiciones = archivosJs(RAIZ).filter(ruta =>
      /const todayInTz|function todayInTz/.test(readFileSync(ruta, 'utf8')))
    expect(definiciones.map(r => relative(RAIZ, r).replace(/\\/g, '/')))
      .toEqual(['lib/dates.js'])
  })

  // Que la lista de excepciones no se vuelva un cajón de sastre
  it('cada excepción trae su razón', () => {
    for (const [archivo, razon] of PERMITIDO) {
      expect(archivo, 'excepción sin archivo').toBeTruthy()
      expect(razon?.length, `"${archivo}" sin razón`).toBeGreaterThan(20)
    }
    expect(PERMITIDO.length, 'demasiadas excepciones: revisar').toBeLessThanOrEqual(3)
  })
})

/* ── EL COBRO SE FECHA POR CUÁNDO OCURRIÓ ────────────────────────────────
   Hermano del barrido de arriba, y por la misma razón: no basta con correr el
   timestamp por la zona horaria si el timestamp es el equivocado.

   `created_at` es GETDATE() AL INSERTAR. Un cobro encolado sin conexión se
   escribe al sincronizar, así que fecharlo por ahí lo mueve de día —y en un
   cierre de mes, de MES—, además de contarlo en el límite diario del día que
   no es. Esto no truena en ninguna otra prueba: se vería meses después como un
   total que no cuadra.                                                       */
describe('los cobros se fechan por cuándo se cobraron', () => {
  it('el momento cae en captured_at y, si no hay, en created_at', () => {
    expect(momentoCobro('p')).toBe('COALESCE(p.captured_at, p.created_at)')
    expect(momentoCobro('purchases')).toContain('purchases.captured_at')
  })

  const leer = (rel) => readFileSync(join(RAIZ, rel), 'utf8')

  it('los reportes de comedor agrupan por el momento del cobro', () => {
    const src = leer('repositories/purchases.repo.js')
    expect(src).toContain('momentoCobro')
    // El día y la hora que se imprime salen del momento, no de la inserción
    expect(src).not.toMatch(/diaLocal\(\s*'p\.created_at'/)
    expect(src).not.toMatch(/horaLocal\(\s*'p\.created_at'/)
  })

  it('el límite diario y el semanal cuentan por el momento del cobro', () => {
    expect(leer('repositories/cobro.repo.js')).toContain('DATEADD(HOUR, ?, ${MOMENTO})')
  })

  /* 🚨 El anti-duplicado comparaba `created_at` y la cola lo sube todo junto:
     el segundo cobro de una persona salía "duplicado" aunque se hubiera
     capturado 90 s después (24-sep-2026). */
  it('el anti-duplicado compara el momento del cobro, no la inserción', () => {
    const src = leer('repositories/cobro.repo.js')
    const cuerpo = src.slice(src.indexOf('const recentPurchase'), src.indexOf('const serviceAccess'))
    expect(cuerpo).toContain('${MOMENTO}')
    expect(cuerpo).not.toMatch(/\bcreated_at\b/)
  })
})
