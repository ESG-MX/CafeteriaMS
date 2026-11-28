import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const isapi = require('./isapi.js')

/* ─────────────────────────────────────────────────────────────────────────
   ADAPTADOR ISAPI, con `fetch` sustituido: lo que puede estar mal no es la red
   sino el CUERPO que se manda —cada campo sale de una trampa medida— y el
   encadenado de páginas.

   ⚠️ Esto NO sustituye tener el lector enfrente. Ver COBRO-FACIAL.md → Las
   trampas del contrato.
───────────────────────────────────────────────────────────────────────── */

const DISP = { ip: '192.168.1.50', puerto: 80, usuario: 'admin', clave: 'x' }
const AHORA = Date.parse('2026-09-19T12:00:00-06:00')

// Devuelve las páginas en orden; captura los cuerpos enviados.
function fingirLector(paginas) {
  const enviados = []
  vi.stubGlobal('fetch', vi.fn(async (_url, opts) => {
    if (opts?.body) enviados.push(JSON.parse(opts.body))
    const p = paginas.shift() ?? { InfoList: [], responseStatusStrg: 'OK' }
    return { ok: true, status: 200, json: async () => ({ AcsEvent: p }) }
  }))
  return enviados
}

const ev = (serialNo, extra = {}) => ({
  major: 5, minor: 75, serialNo, employeeNoString: '2',
  time: '2026-09-19T11:59:50-06:00', ...extra,
})

afterEach(() => { vi.unstubAllGlobals() })

describe('el cuerpo que se manda', () => {
  it('lleva SIEMPRE los dos seriales', async () => {
    const enviados = fingirLector([{ InfoList: [ev(79)], responseStatusStrg: 'OK' }])
    await isapi.eventosDesde(DISP, 158, AHORA)
    const cond = enviados[0].AcsEventCond
    expect(cond.beginSerialNo).toBe(158)
    expect(cond.endSerialNo).toBe(isapi.SERIAL_MAX)
  })

  /* 🚨 Medido: `endSerialNo: 0` está fuera de rango (`@min` es 1) y mandar
     `beginSerialNo` solo devuelve `badJsonContent … wrong.endSerialNo`. */
  it('el tope NO es 0', async () => {
    const enviados = fingirLector([{ InfoList: [], responseStatusStrg: 'OK' }])
    await isapi.eventosDesde(DISP, 1, AHORA)
    expect(enviados[0].AcsEventCond.endSerialNo).toBeGreaterThan(0)
  })

  it('respeta el tope de 30 por página del firmware', async () => {
    const enviados = fingirLector([{ InfoList: [], responseStatusStrg: 'OK' }])
    await isapi.eventosDesde(DISP, 1, AHORA)
    expect(enviados[0].AcsEventCond.maxResults).toBeLessThanOrEqual(30)
  })

  /* ⛔ El puente NO filtra: qué cuenta como cobro vive en CafeteriaMS, y el cursor del
       navegador tiene que ver TODOS los eventos o los de abajo se re-piden para
       siempre.
       🚨 Pero el nodo va SIEMPRE, en 0 (= todos): omitirlo hace que el firmware
       conteste `MessageParametersLack` y no devuelva nada. */
  it('manda minor en 0: exigido por el firmware, y no filtra', async () => {
    const enviados = fingirLector([{ InfoList: [], responseStatusStrg: 'OK' }])
    await isapi.eventosDesde(DISP, 1, AHORA)
    expect(enviados[0].AcsEventCond.minor).toBe(0)
  })
})

/* La ventana es generosa a propósito: acotarla al día se rompe en la medianoche
   y con cualquier desfase del reloj del aparato. Lo viejo lo descarta
   `eventosLector.js` en el navegador, que es donde vive esa regla. */
describe('ventana de tiempo', () => {
  it('abarca hacia atrás y también hacia adelante', () => {
    const { startTime, endTime } = isapi.ventana(AHORA)
    expect(Date.parse(startTime)).toBeLessThan(AHORA)
    expect(Date.parse(endTime)).toBeGreaterThan(AHORA)
  })

  it('cubre al menos un día hacia atrás', () => {
    const { startTime } = isapi.ventana(AHORA)
    expect(AHORA - Date.parse(startTime)).toBeGreaterThanOrEqual(24 * 3600_000)
  })
})

describe('encadenado de páginas', () => {
  it('sigue mientras el aparato diga MORE', async () => {
    fingirLector([
      { InfoList: [ev(1), ev(2)], responseStatusStrg: 'MORE' },
      { InfoList: [ev(3)],        responseStatusStrg: 'OK' },
    ])
    const r = await isapi.eventosDesde(DISP, 1, AHORA)
    expect(r.map(e => e.serialNo)).toEqual([1, 2, 3])
  })

  it('se detiene cuando ya no hay más', async () => {
    fingirLector([{ InfoList: [ev(1)], responseStatusStrg: 'OK' }])
    expect(await isapi.eventosDesde(DISP, 1, AHORA)).toHaveLength(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  /* 🚨 ARRANQUE EN FRÍO: con el cursor en 0 el aparato tiene el día entero.
     Sin tope, la primera llamada devolvería una avalancha. Lo que no quepa se
     recoge en el siguiente sondeo, que ocurre en menos de un segundo. */
  it('corta en el tope de páginas aunque el aparato siga diciendo MORE', async () => {
    fingirLector(Array.from({ length: 20 },
      (_, i) => ({ InfoList: [ev(i + 1)], responseStatusStrg: 'MORE' })))
    const r = await isapi.eventosDesde(DISP, 1, AHORA)
    expect(r).toHaveLength(isapi.MAX_PAGINAS)
  })

  // Una página vacía con MORE colgaría el bucle si no se cortara
  it('una página vacía detiene el encadenado', async () => {
    fingirLector([{ InfoList: [], responseStatusStrg: 'MORE' }])
    expect(await isapi.eventosDesde(DISP, 1, AHORA)).toHaveLength(0)
  })
})

/* Los motivos se distinguen porque la pantalla tiene que mandar a revisar la
   máquina correcta: "las credenciales ya no sirven" y "el lector no contesta"
   se arreglan en lugares distintos. */
describe('fallos del lector', () => {
  it('un 401 se reporta como problema de credenciales', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, headers: { get: () => null } })))
    await expect(isapi.eventosDesde(DISP, 1, AHORA)).rejects.toMatchObject({ codigo: 'auth' })
  })

  it('otro error del lector se reporta aparte', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, headers: { get: () => null } })))
    await expect(isapi.eventosDesde(DISP, 1, AHORA)).rejects.toMatchObject({ codigo: 'lector' })
  })

  it('si el lector no contesta, el estado lo dice sin tronar', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('ECONNREFUSED') }))
    expect(await isapi.estadoDispositivo(DISP)).toEqual({ ok: false, motivo: 'inalcanzable' })
  })
})
