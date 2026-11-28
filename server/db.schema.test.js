import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   TIPO DE LAS COLUMNAS DE DINERO.

   FLOAT es binario: 73.00 no se guarda exacto, y los reportes suman EN SQL
   (`SUM(p.price)` en el Cierre de Mes, `SUM(o.total)` y el IVA en Ventas).
   Miles de renglones de deriva binaria pueden dejar un centavo de diferencia
   justo en los documentos que se facturan y se declaran.

   Estas pruebas leen db.js. No hay base aquí, así que un tipo mal declarado no
   truena en ninguna otra prueba: se vería en producción, meses después, como un
   total que no cuadra contra la conciliación del cliente.
───────────────────────────────────────────────────────────────────────── */

const src = readFileSync(new URL('./db.js', import.meta.url), 'utf8')

// Bloques `CREATE TABLE x ( ... )` → [tabla, cuerpo]
const tablas = [...src.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\s*\)`/g)]
  .map(m => [m[1], m[2]])

const columnas = (regexTipo) => tablas.flatMap(([tabla, cuerpo]) =>
  [...cuerpo.matchAll(regexTipo)].map(c => `${tabla}.${c[1]}`))

describe('el dinero se guarda en DECIMAL, no en FLOAT', () => {
  /* Excepciones justificadas: una columna que de verdad sea un número real
     (un peso, un porcentaje) va aquí CON su razón. Hoy no hay ninguna: las 14
     que había eran todas importes. */
  const PERMITIDO = []

  it('ninguna columna se declara FLOAT', () => {
    const hallazgos = columnas(/^\s*(\w+)\s+FLOAT/gm)
      .filter(c => !PERMITIDO.some(([col]) => col === c))
    expect(hallazgos, `Usa DECIMAL(10,2):\n${hallazgos.join('\n')}`).toEqual([])
  })

  it('cada excepción trae su razón', () => {
    for (const [col, razon] of PERMITIDO)
      expect(razon?.length, `"${col}" sin razón`).toBeGreaterThan(20)
  })

  it('tampoco por la vía de addColIfMissing', () => {
    const hallazgos = [...src.matchAll(/addColIfMissing\('(\w+)',\s*'(\w+)',\s*'FLOAT/g)]
      .map(m => `${m[1]}.${m[2]}`)
    expect(hallazgos, `Usa DECIMAL(10,2):\n${hallazgos.join('\n')}`).toEqual([])
  })
})

/* 🚨 Cambiar el CREATE TABLE NO arregla las bases que ya existen: producción
   seguiría en FLOAT indefinidamente mientras una base nueva se ve correcta.
   Es el mismo patrón que ya mordió con `charge_colacion_service` — el esquema
   decía una cosa y lo que corría decía otra. */
describe('la migración cubre lo declarado', () => {
  const declaradas = columnas(/^\s*(\w+)\s+DECIMAL\(10,2\)/gm)

  const bloque = src.match(/for \(const \[t, c\] of \[([\s\S]*?)\]\) await moneyCol/)
  const migradas = new Set([...(bloque?.[1] ?? '').matchAll(/\['?(\w+)'?,\s*'(\w+)'\]/g)]
    .map(m => `${m[1]}.${m[2]}`))

  // Nació DECIMAL en ago-2026 con la tabla de cargos: nunca fue FLOAT, así que
  // no hay nada que convertir.
  const SIN_MIGRAR = ['comanda_services.service_price']

  it('el barrido encuentra las columnas (si no, se quedó ciego)', () => {
    expect(declaradas.length).toBeGreaterThanOrEqual(13)
    expect(migradas.size).toBeGreaterThanOrEqual(13)
  })

  it('toda columna DECIMAL declarada tiene su conversión', () => {
    const faltantes = declaradas.filter(c => !migradas.has(c) && !SIN_MIGRAR.includes(c))
    expect(faltantes, `Agrégalas al for de moneyCol():\n${faltantes.join('\n')}`).toEqual([])
  })

  it('la conversión no apunta a columnas que ya no existen', () => {
    const sobran = [...migradas].filter(c => !declaradas.includes(c))
    expect(sobran, `Ya no están en el esquema:\n${sobran.join('\n')}`).toEqual([])
  })

  it('conserva la nulabilidad en vez de forzar NOT NULL', () => {
    const helper = src.slice(src.indexOf('async function moneyCol'))
    expect(helper).toMatch(/IS_NULLABLE/)
    expect(helper).toMatch(/'NOT NULL' : 'NULL'/)
  })

  /* Quedarse en FLOAT es el estado de hoy; tumbar el arranque por esto sería
     peor que el defecto que corrige. */
  it('un fallo de conversión no impide arrancar', () => {
    const helper = src.slice(src.indexOf('async function moneyCol'),
                             src.indexOf('async function colExists'))
    expect(helper).toMatch(/try\s*\{/)
    expect(helper).toMatch(/catch/)
  })
})
