import { describe, it, expect } from 'vitest'
import { recordar, buscar, VIGENCIA_MS, listarDeUnidad } from './clavesRecientes.js'
import { MAX_ANTIGUEDAD_MS } from './eventosLector.js'

/* ─────────────────────────────────────────────────────────────────────────
   CLAVES QUE LA CENTRAL YA CONFIRMÓ.

   El hueco: un cobro que la central ya registró y, en los 2 min siguientes,
   un F5 sin red. El lector relee esos 2 min y el mismo evento volvía a
   encolarse y a anunciarse. Reproducido el 23-sep-2026 (face:834).
───────────────────────────────────────────────────────────────────────── */

const memoria = () => {
  const m = new Map()
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }
}
const T0 = 1_800_000_000_000
const RESP = {
  status: 'approved', purchase_id: 278, employee_name: 'Juan', employee_number: '2',
  service_name: 'Desayuno', price: 150, client_id: 129, timestamp: '2026-09-23T16:14:52.067Z',
  duplicada: false,
}

describe('recordar y encontrar', () => {
  it('encuentra la clave con el resultado ORIGINAL, hora incluida', () => {
    const s = memoria()
    recordar(129, 'face:834:2026-09-23', RESP, s, T0)
    const e = buscar(129, 'face:834:2026-09-23', s, T0 + 60_000)
    expect(e.resultado).toEqual({
      employee_name: 'Juan', employee_number: '2',
      service_name: 'Desayuno', price: 150, timestamp: '2026-09-23T16:14:52.067Z',
    })
  })

  it('una clave que no se recordó no existe', () => {
    const s = memoria()
    recordar(129, 'face:834:2026-09-23', RESP, s, T0)
    expect(buscar(129, 'face:835:2026-09-23', s, T0)).toBe(null)
  })

  /* 🚨 super_admin cambia de empresa en el Scanner, y el consecutivo del lector
     de otra unidad puede coincidir: contestaría "ya registrado" de otro. */
  it('está acotada a la unidad', () => {
    const s = memoria()
    recordar(129, 'face:834:2026-09-23', RESP, s, T0)
    expect(buscar(130, 'face:834:2026-09-23', s, T0)).toBe(null)
  })

  it('sin clave o sin unidad no guarda ni encuentra', () => {
    const s = memoria()
    expect(recordar(129, undefined, RESP, s, T0)).toBe(false)
    expect(recordar(null, 'k', RESP, s, T0)).toBe(false)
    expect(buscar(129, undefined, s, T0)).toBe(null)
  })

  it('recordar dos veces la misma clave deja un solo renglón con el último', () => {
    const s = memoria()
    recordar(129, 'k', RESP, s, T0)
    recordar(129, 'k', { ...RESP, price: 99 }, s, T0 + 1000)
    expect(JSON.parse(s.getItem('cms_claves_confirmadas'))).toHaveLength(1)
    expect(buscar(129, 'k', s, T0 + 1000).resultado.price).toBe(99)
  })
})

describe('caducidad', () => {
  it('caduca pasada la vigencia', () => {
    const s = memoria()
    recordar(129, 'k', RESP, s, T0)
    expect(buscar(129, 'k', s, T0 + VIGENCIA_MS - 1)).not.toBe(null)
    expect(buscar(129, 'k', s, T0 + VIGENCIA_MS)).toBe(null)
  })

  /* 🚨 CABLEADO: si caducara antes de que el lector deje de releer, el hueco
     reabre en silencio. */
  it('dura MÁS que la relectura del lector', () => {
    expect(VIGENCIA_MS).toBeGreaterThan(MAX_ANTIGUEDAD_MS)
  })

  it('lo caducado se limpia al escribir', () => {
    const s = memoria()
    recordar(129, 'vieja', RESP, s, T0)
    recordar(129, 'nueva', RESP, s, T0 + VIGENCIA_MS + 1)
    const guardado = JSON.parse(s.getItem('cms_claves_confirmadas'))
    expect(guardado.map(e => e.clave)).toEqual(['nueva'])
  })

  // Un reloj movido hacia atrás no puede dejar una clave viva para siempre
  it('una marca en el FUTURO no cuenta', () => {
    const s = memoria()
    recordar(129, 'k', RESP, s, T0 + 3_600_000)
    expect(buscar(129, 'k', s, T0)).toBe(null)
  })
})

describe('falla suave', () => {
  it('sin almacén usable no truena', () => {
    const roto = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') } }
    expect(recordar(129, 'k', RESP, roto, T0)).toBe(false)
    expect(buscar(129, 'k', roto, T0)).toBe(null)
  })

  it('basura guardada se lee como vacío', () => {
    const s = memoria()
    s.setItem('cms_claves_confirmadas', '{no es json')
    expect(buscar(129, 'k', s, T0)).toBe(null)
    expect(recordar(129, 'k', RESP, s, T0)).toBe(true)
  })
})

/* Para reconstruir la espera por persona tras un reinicio hace falta saber A
   QUIÉN y CUÁNDO (según el lector). `buscar` no cambia. */
describe('recordar con origen', () => {
  const ORIGEN = { identificador: '5', metodo: 'external_device', ocurrido_en: '2026-09-24T22:09:03.000Z' }

  it('guarda a quién, con qué método y la hora del lector', () => {
    const s = memoria()
    recordar(129, 'face:1190:2026-09-24', RESP, s, T0, ORIGEN)
    const e = buscar(129, 'face:1190:2026-09-24', s, T0 + 1000)
    expect(e.identificador).toBe('5')
    expect(e.metodo).toBe('external_device')
    expect(e.ocurrido_en).toBe('2026-09-24T22:09:03.000Z')
  })

  it('sin origen sigue funcionando como antes (campos en null)', () => {
    const s = memoria()
    recordar(129, 'k', RESP, s, T0)
    const e = buscar(129, 'k', s, T0 + 1000)
    expect(e.resultado.timestamp).toBe(RESP.timestamp)
    expect(e.identificador).toBeNull()
    expect(e.metodo).toBeNull()
  })

  it('listarDeUnidad: solo lo vigente de esa unidad', () => {
    const s = memoria()
    recordar(129, 'a', RESP, s, T0, ORIGEN)
    recordar(130, 'b', RESP, s, T0, ORIGEN)
    expect(listarDeUnidad(129, s, T0 + 1000).map(e => e.clave)).toEqual(['a'])
    expect(listarDeUnidad(129, s, T0 + VIGENCIA_MS + 1)).toEqual([])
    expect(listarDeUnidad(null, s, T0)).toEqual([])
  })
})
