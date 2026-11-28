import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  LLAVE_CURSOR, VIGENCIA_CURSOR_MS, aparatoDe, anclaDe,
  guardarCursor, leerCursor, borrarCursor, verificarCursor, reintentable, PAUSA_TRAS_ERROR_MS,
} from './cursorLector'
import { cobrablesDe, MAX_ANTIGUEDAD_MS } from './eventosLector'

/* Almacén de memoria con la interfaz de sessionStorage. */
const memoria = () => {
  const m = new Map()
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  }
}

const AHORA = Date.parse('2026-09-25T17:10:40Z')
const APARATO = { ip: '192.168.1.64', puerto: 80 }
const ev = (serialNo, time, extra = {}) => ({
  major: 5, minor: 75, serialNo, employeeNoString: '2', time, ...extra,
})
const ANCLA = { serial: 1349, time: '2026-09-25T11:10:36-06:00' }
const guardado = (storage, extra = {}) =>
  guardarCursor({ clientId: 129, aparato: APARATO, cursor: 1350, ancla: ANCLA, ...extra }, storage, AHORA)

afterEach(() => vi.unstubAllGlobals())

describe('guardar y leer el cursor', () => {
  it('lo que se guarda se lee igual en la misma unidad y aparato', () => {
    const s = memoria()
    expect(guardado(s)).toBe(true)
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA + 1000))
      .toEqual({ cursor: 1350, ancla: ANCLA })
  })

  it('el puerto por default es 80 (la copia puede no traerlo)', () => {
    expect(aparatoDe({ ip: '10.0.0.5' })).toBe('10.0.0.5:80')
    expect(aparatoDe(null)).toBeNull()
  })

  it('otra unidad no lo usa', () => {
    const s = memoria(); guardado(s)
    expect(leerCursor({ clientId: 130, aparato: APARATO }, s, AHORA)).toBeNull()
  })

  it('otro aparato no lo usa: sus seriales son otra numeración', () => {
    const s = memoria(); guardado(s)
    expect(leerCursor({ clientId: 129, aparato: { ip: '192.168.1.65', puerto: 80 } }, s, AHORA)).toBeNull()
  })

  it('vence a los 10 minutos', () => {
    const s = memoria(); guardado(s)
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA + VIGENCIA_CURSOR_MS)).not.toBeNull()
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA + VIGENCIA_CURSOR_MS + 1)).toBeNull()
  })

  it('los 10 min superan los 2 de la relectura en frío', () => {
    expect(VIGENCIA_CURSOR_MS).toBeGreaterThan(2 * 60 * 1000)
  })

  it('una marca en el futuro no se toma como fresca', () => {
    const s = memoria(); guardado(s)
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA - 1000)).toBeNull()
  })

  it('no guarda si el ancla no es el evento anterior al cursor', () => {
    const s = memoria()
    expect(guardado(s, { cursor: 1360 })).toBe(false)
    expect(guardado(s, { ancla: null })).toBe(false)
    expect(guardado(s, { ancla: { serial: 1349, time: null } })).toBe(false)
    expect(s.getItem(LLAVE_CURSOR)).toBeNull()
  })

  it('basura en el almacén no truena: se arranca en frío', () => {
    const s = memoria()
    s.setItem(LLAVE_CURSOR, '{no es json')
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA)).toBeNull()
    s.setItem(LLAVE_CURSOR, JSON.stringify({ client_id: '129', aparato: '192.168.1.64:80',
      cursor: 1350, ancla: { serial: 1200, time: 'x' }, guardado_en: AHORA }))
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA)).toBeNull()
  })

  it('sin almacén (bloqueado o que truena) falla suave', () => {
    const roto = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') }, removeItem: () => { throw new Error('x') } }
    expect(guardado(roto)).toBe(false)
    expect(leerCursor({ clientId: 129, aparato: APARATO }, roto, AHORA)).toBeNull()
    expect(() => borrarCursor(roto)).not.toThrow()
  })

  /* Sin almacén de verdad: en el navegador `sessionStorage` siempre existe, pero en Node 25+ también hay uno global
     (Web Storage), así que el caso «no hay ninguno» se simula quitándolo del entorno. */
  it('sin ningún almacén disponible tampoco truena', () => {
    vi.stubGlobal('sessionStorage', undefined)
    expect(guardado(undefined)).toBe(false)
  })

  it('borrarCursor lo quita', () => {
    const s = memoria(); guardado(s); borrarCursor(s)
    expect(leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA)).toBeNull()
  })
})

describe('el ancla es el mayor serial de la tanda', () => {
  it('aunque no venga al final (el serialNo no sigue el orden)', () => {
    expect(anclaDe([ev(74, 'a'), ev(76, 'b'), ev(75, 'c')])).toEqual({ serial: 76, time: 'b' })
    expect(anclaDe([])).toBeNull()
  })
})

describe('verificar el cursor contra el lector', () => {
  const G = { cursor: 1350, ancla: ANCLA }

  it('el ancla volvió idéntica: sirve, y el ancla ya no se reprocesa', () => {
    const v = verificarCursor([ev(1349, ANCLA.time), ev(1350, 'x'), ev(1351, 'y')], G)
    expect(v.valido).toBe(true)
    expect(v.eventos.map(e => e.serialNo)).toEqual([1350, 1351])
  })

  it('sin eventos nuevos desde el F5 también sirve', () => {
    expect(verificarCursor([ev(1349, ANCLA.time)], G)).toEqual({ valido: true, eventos: [] })
  })

  /* 🚨 El caso que hace peligroso persistir: el lector reinició su contador y
     ya no tiene el 1349. Sin esta guarda el kiosco pediría "desde 1350" para
     siempre y nadie cobraría. */
  it('contador reiniciado o log limpio: el ancla no vuelve y se descarta', () => {
    expect(verificarCursor([], G).valido).toBe(false)
  })

  it('mismo serial con otra hora (aparato reemplazado): se descarta', () => {
    expect(verificarCursor([ev(1349, '2026-09-25T09:00:00-06:00')], G).valido).toBe(false)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LOS ESCENARIOS DE LA PRUEBA, de punta a punta con las reglas puras.
   El hook no se puede montar en `node`: aquí se juega lo que él hace con ellas.
───────────────────────────────────────────────────────────────────────── */
describe('escenarios del F5 (25-sep-2026)', () => {
  const t = (seg) => new Date(AHORA + seg * 1000).toISOString()

  it('escenario B: cobró, se fue, F5 → no se relee nada', () => {
    const s = memoria()
    /* Antes del F5: el cobro (1346) y dos eventos frenados mientras se retiraba. */
    const antes = [ev(1346, t(-8)), ev(1347, t(-5)), ev(1349, t(-2))]
    const { cursor } = cobrablesDe(antes, { ahora: AHORA })
    guardarCursor({ clientId: 129, aparato: APARATO, cursor, ancla: anclaDe(antes) }, s, AHORA)

    /* F5: el lector devuelve desde el ancla y no hay nadie enfrente. */
    const guardadoLeido = leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA + 6000)
    const v = verificarCursor([ev(1349, t(-2))], guardadoLeido)
    expect(v.valido).toBe(true)
    expect(cobrablesDe(v.eventos, { ahora: AHORA + 6000 }).cobrables).toEqual([])
  })

  it('escenario A: sigue enfrente, F5 → sus eventos NUEVOS sí llegan', () => {
    const s = memoria()
    const antes = [ev(1346, t(-8)), ev(1349, t(-2))]
    guardarCursor({ clientId: 129, aparato: APARATO, cursor: 1350, ancla: anclaDe(antes) }, s, AHORA)
    const g = leerCursor({ clientId: 129, aparato: APARATO }, s, AHORA + 6000)
    const v = verificarCursor([ev(1349, t(-2)), ev(1352, t(5))], g)
    const { cobrables } = cobrablesDe(v.eventos, { ahora: AHORA + 6000 })
    expect(cobrables.map(c => c.evento_id)).toEqual([1352])
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LO QUE EL CURSOR ABRIÓ: un cobro que terminó en ERROR se perdía al F5.
   Antes la relectura lo reenviaba; ahora el hook borra lo guardado y deja de
   guardar mientras el evento siga siendo cobrable.
───────────────────────────────────────────────────────────────────────── */
describe('qué cobro queda reintentable con un F5', () => {
  it('un ERROR sí: 500 de la central, sin copia, sesión vencida', () => {
    expect(reintentable({ status: 'error', reason: 'Error al procesar el cobro' })).toBe(true)
  })

  it('un rechazo de negocio NO: la central contestaría lo mismo', () => {
    expect(reintentable({ status: 'rejected', reason: 'Límite diario alcanzado' })).toBe(false)
  })

  it('un aprobado NO, tampoco uno releído ni uno sin red', () => {
    expect(reintentable({ status: 'approved' })).toBe(false)
    expect(reintentable({ status: 'approved', duplicada: true })).toBe(false)
    expect(reintentable({ status: 'approved', local: true })).toBe(false)
  })

  it('sin resultado no se decide nada', () => {
    expect(reintentable(undefined)).toBe(false)
    expect(reintentable(null)).toBe(false)
  })

  it('la pausa cubre toda la vida cobrable del evento fallido', () => {
    expect(PAUSA_TRAS_ERROR_MS).toBeGreaterThanOrEqual(MAX_ANTIGUEDAD_MS)
  })
})
