import { describe, it, expect } from 'vitest'
import {
  MAX_ANTIGUEDAD_MS, normalizar, esRancio, cobrablesDe, horaDelEvento,
  desfaseValido, DESFASE_MAX_MS,
} from './eventosLector.js'

/* ─────────────────────────────────────────────────────────────────────────
   COMPENSACIÓN DEL DESFASE DEL RELOJ DEL LECTOR.

   `desfaseMs` = hora del lector − hora del kiosco, medida por el puente. El
   lector va a mano y se desvía; sin compensar, atrasado >2 min nadie cobra y
   adelantado se estira la ventana de 2 min. Los dos signos van probados porque
   un signo invertido lo rompe todo sin que nada truene.
   Ver COBRO-FACIAL.md → El reloj del lector va a MANO.
───────────────────────────────────────────────────────────────────────── */
const REAL = Date.parse('2026-10-01T12:00:00-06:00')            // la hora de verdad

/* El evento que el lector SELLA: la hora real de lo ocurrido más su propio desfase. */
const evento = (segundosAntes, desfaseS, extra = {}) => ({
  major: 5, minor: 75, serialNo: 500, employeeNoString: '7', ...extra,
  time: new Date(REAL - segundosAntes * 1000 + desfaseS * 1000).toISOString(),
})

describe('desfase del reloj del lector', () => {
  it('lector ATRASADO 5 min: sin compensar nadie cobra; compensando sí', () => {
    const e = evento(10, -300)            // pasó hace 10 s; el lector lo sella 5 min atrás
    expect(esRancio(e, REAL)).toBe(true)  // hoy: se ve rancio → NADIE cobra
    expect(esRancio(e, REAL, MAX_ANTIGUEDAD_MS, -300_000)).toBe(false)
    expect(cobrablesDe([e], { ahora: REAL }).cobrables).toHaveLength(0)
    expect(cobrablesDe([e], { ahora: REAL, desfaseMs: -300_000 }).cobrables).toHaveLength(1)
  })

  it('lector ADELANTADO 5 min: sin compensar uno viejo se cobra; compensando no', () => {
    const viejo = evento(180, 300)        // pasó hace 3 min; el lector lo sella 2 min en el futuro
    expect(esRancio(viejo, REAL)).toBe(false)   // hoy: pasa como reciente
    expect(esRancio(viejo, REAL, MAX_ANTIGUEDAD_MS, 300_000)).toBe(true)
    expect(cobrablesDe([viejo], { ahora: REAL }).cobrables).toHaveLength(1)
    expect(cobrablesDe([viejo], { ahora: REAL, desfaseMs: 300_000 }).cobrables).toHaveLength(0)
  })

  it('adelantado 15 s (lo medido): la ventana de 2 min vuelve a ser exacta', () => {
    const casi = evento(125, 15)          // hace 2:05 reales
    expect(esRancio(casi, REAL)).toBe(false)    // hoy: se estira ~15 s
    expect(esRancio(casi, REAL, MAX_ANTIGUEDAD_MS, 15_000)).toBe(true)
    const justo = evento(115, 15)         // hace 1:55 reales
    expect(esRancio(justo, REAL, MAX_ANTIGUEDAD_MS, 15_000)).toBe(false)
  })

  it('SIN desfase el resultado es idéntico al de antes', () => {
    for (const s of [0, 30, 119, 121, 600]) {
      const e = evento(s, 0)
      expect(esRancio(e, REAL, MAX_ANTIGUEDAD_MS, 0)).toBe(esRancio(e, REAL))
      expect(esRancio(e, REAL, MAX_ANTIGUEDAD_MS, undefined)).toBe(esRancio(e, REAL))
    }
    const tanda = [evento(10, 0), evento(500, 0, { serialNo: 501 })]
    expect(cobrablesDe(tanda, { ahora: REAL }).cobrables.map(c => c.evento_id))
      .toEqual(cobrablesDe(tanda, { ahora: REAL, desfaseMs: 0 }).cobrables.map(c => c.evento_id))
  })

  /* Compensar es opcional: un número raro no puede desactivar la protección. */
  it('un desfase ilegible, ausente o absurdo vale 0', () => {
    for (const malo of [undefined, null, NaN, Infinity, '300000', {}, DESFASE_MAX_MS + 1, -DESFASE_MAX_MS - 1])
      expect(desfaseValido(malo), String(malo)).toBe(0)
    expect(desfaseValido(-300_000)).toBe(-300_000)
    expect(desfaseValido(DESFASE_MAX_MS)).toBe(DESFASE_MAX_MS)
  })

  it('con un desfase absurdo se comporta como hoy (no lo "arregla" con un invento)', () => {
    const e = evento(10, -300)
    expect(cobrablesDe([e], { ahora: REAL, desfaseMs: -13 * 3600_000 }).cobrables).toHaveLength(0)
  })

  it('el cursor no depende del desfase: avanza sobre toda la tanda', () => {
    const tanda = [evento(10, -300), evento(20, -300, { serialNo: 501 })]
    expect(cobrablesDe(tanda, { ahora: REAL, desfaseMs: -300_000 }).cursor)
      .toBe(cobrablesDe(tanda, { ahora: REAL }).cursor)
  })

  it('el orden por hora del evento no cambia: el desfase es igual para todos', () => {
    const r = cobrablesDe(
      [evento(5, -300, { serialNo: 2 }), evento(30, -300, { serialNo: 1 })],
      { ahora: REAL, desfaseMs: -300_000 })
    expect(r.cobrables.map(c => c.evento_id)).toEqual([1, 2])
  })
})

describe('la hora que se devuelve y la que se juzga', () => {
  /* 🚨 Lo que NO debe pasar: que la hora DEVUELTA cambie de línea de tiempo. La
     espera por persona la compara contra horas del lector guardadas de cobros
     anteriores (cola y claves recientes). */
  it('horaDelEvento devuelve la hora del LECTOR, no la corregida', () => {
    const e = evento(10, -300)
    const [c] = cobrablesDe([e], { ahora: REAL, desfaseMs: -300_000 }).cobrables
    expect(c.desfase_ms).toBe(-300_000)
    expect(horaDelEvento(c, REAL)).toBe(Date.parse(e.time))
  })

  it('la credibilidad sí se juzga en hora del kiosco: adelantado >30 s ya no cae a "ahora"', () => {
    const e = evento(10, 90)              // lector 90 s adelantado
    const [conDesfase] = cobrablesDe([e], { ahora: REAL, desfaseMs: 90_000 }).cobrables
    expect(horaDelEvento(conDesfase, REAL)).toBe(Date.parse(e.time))
    // Sin compensar, el mismo evento se ve "del futuro" y cae a la hora actual
    const [sinDesfase] = cobrablesDe([e], { ahora: REAL }).cobrables
    expect(horaDelEvento(sinDesfase, REAL)).toBe(REAL)
  })

  it('un evento sin desfase estampado (uno viejo, de otra fuente) se juzga como siempre', () => {
    const ahora = REAL
    expect(horaDelEvento({ ocurrido_en: new Date(ahora - 5000).toISOString() }, ahora)).toBe(ahora - 5000)
    expect(horaDelEvento({ ocurrido_en: new Date(ahora + 60_000).toISOString() }, ahora)).toBe(ahora)
  })

  it('el desfase estampado NO viaja en lo que normalizar entrega al cobro', () => {
    expect(Object.keys(normalizar(evento(1, 0))).sort())
      .toEqual(['evento_id', 'external_employee_id', 'ocurrido_en'])
  })
})
