import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  selloDeSw, esMismaVersion, selloDelServidor, debeRevisar, MIN_ENTRE_REVISIONES_MS, RE_SELLO,
} from './versionSw.js'

/* ─────────────────────────────────────────────────────────────────────────
   EL RELEVO DEL SERVICE WORKER — ¿ya tengo esta versión? ¿toca revisar?
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('leer el sello de sw.js', () => {
  it('saca el sello de la línea que escribe el build', () => {
    expect(selloDeSw("const CACHE = 'cms-2026-11-06 18:46'\nconst ASSETS = []")).toBe('2026-11-06 18:46')
  })

  it('sin la línea, o con basura, devuelve null', () => {
    expect(selloDeSw('')).toBe(null)
    expect(selloDeSw(null)).toBe(null)
    expect(selloDeSw(undefined)).toBe(null)
    expect(selloDeSw('<html>503 Service Unavailable</html>')).toBe(null)
  })

  it('🚨 reconoce el formato REAL de la plantilla del worker', () => {
    // Si alguien cambia esa línea de sw-plantilla.js, el aviso falso volvería a salir en silencio.
    const plantilla = leer('../../sw-plantilla.js')
    expect(plantilla).toMatch(RE_SELLO)
    expect(selloDeSw(plantilla.replaceAll('__BUILD__', '2026-11-06 18:46'))).toBe('2026-11-06 18:46')
  })

  it('el sello que escribe vite.config.js es el mismo formato que VERSION', () => {
    // vite.config.js: `new Date().toISOString().slice(0,16).replace('T',' ')` → «AAAA-MM-DD HH:MM»
    const vite = leer('../../vite.config.js')
    expect(vite).toMatch(/slice\(0, 16\)\.replace\('T', ' '\)/)
    expect(vite).toMatch(/replaceAll\('__BUILD__', BUILD\)/)
  })
})

describe('¿es la misma versión?', () => {
  it('mismo sello: sí', () => {
    expect(esMismaVersion('2026-11-06 18:46', '2026-11-06 18:46')).toBe(true)
  })

  it('sello distinto: no', () => {
    expect(esMismaVersion('2026-11-06 19:10', '2026-11-06 18:46')).toBe(false)
  })

  it('🚨 si no se pudo leer el sello NO se asume que es la misma: ante la duda, se avisa', () => {
    expect(esMismaVersion(null, '2026-11-06 18:46')).toBe(false)
    expect(esMismaVersion(undefined, '2026-11-06 18:46')).toBe(false)
  })

  it('compara como texto', () => {
    expect(esMismaVersion(5, '5')).toBe(true)
  })
})

describe('pedir el sello al servidor', () => {
  const respuesta = (ok, texto) => ({ ok, text: async () => texto })

  it('devuelve el sello y pide la RED, no el caché', async () => {
    let init
    const sello = await selloDelServidor(async (u, i) => { init = { u, ...i }; return respuesta(true, "const CACHE = 'cms-X1'") }, '/sw.js')
    expect(sello).toBe('X1')
    expect(init.cache).toBe('no-store')
    expect(init.u).toBe('/sw.js')
  })

  it('una respuesta con error (503 del reinicio) da null', async () => {
    expect(await selloDelServidor(async () => respuesta(false, ''))).toBe(null)
  })

  it('un fallo de red da null y NO lanza', async () => {
    await expect(selloDelServidor(async () => { throw new Error('Network down') })).resolves.toBe(null)
  })

  it('una respuesta sin el sello da null', async () => {
    expect(await selloDelServidor(async () => respuesta(true, '<html></html>'))).toBe(null)
  })
})

describe('cuándo revisar si hay versión nueva', () => {
  const T0 = 1_800_000_000_000

  it('la primera vez siempre', () => {
    expect(debeRevisar(T0, 0)).toBe(true)
    expect(debeRevisar(T0, NaN)).toBe(true)
    expect(debeRevisar(T0, undefined)).toBe(true)
  })

  it('no antes del mínimo: alternar pestañas no dispara una revisión por clic', () => {
    expect(debeRevisar(T0 + 10_000, T0)).toBe(false)
    expect(debeRevisar(T0 + MIN_ENTRE_REVISIONES_MS - 1, T0)).toBe(false)
  })

  it('al cumplirse el mínimo, sí', () => {
    expect(debeRevisar(T0 + MIN_ENTRE_REVISIONES_MS, T0)).toBe(true)
  })

  it('el mínimo es corto (volver a la pestaña tiene que sentirse inmediato) pero no cero', () => {
    expect(MIN_ENTRE_REVISIONES_MS).toBeGreaterThanOrEqual(30_000)
    expect(MIN_ENTRE_REVISIONES_MS).toBeLessThanOrEqual(5 * 60_000)
  })
})
