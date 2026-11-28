import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   HORARIOS DE COBRO.

   🚨 El caso que motivó esto: en Demo Company A quedó "Comida Sores" de 14:00 a
   04:00 los lunes, martes y miércoles. La consulta del cobro es un rango
   simple —`start_time <= ? AND end_time >= ?`— así que esos tres días el
   servicio NO EXISTÍA a ninguna hora, y nada lo avisaba. La gente de Sores no
   podía comer y el mensaje decía "servicio no autorizado", que manda a revisar
   los permisos en vez del horario.

   El PUT no validaba nada: por ahí entró.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { validarHorario, esHora, aMinutos } = require('./horarios.js')

const base = (extra = {}) =>
  ({ service_type_id: 1, day_of_week: 2, start_time: '14:00', end_time: '16:00', ...extra })

describe('horario válido', () => {
  it('devuelve el horario normalizado', () => {
    expect(validarHorario(base())).toEqual(
      { service_type_id: 1, day_of_week: 2, start_time: '14:00', end_time: '16:00' })
  })

  // La pantalla manda los números como texto
  it('normaliza servicio y día que llegan como texto', () => {
    expect(validarHorario(base({ service_type_id: '3', day_of_week: '0' })))
      .toMatchObject({ service_type_id: 3, day_of_week: 0 })
  })

  it('un minuto de diferencia basta', () => {
    expect(() => validarHorario(base({ start_time: '14:00', end_time: '14:01' }))).not.toThrow()
  })
})

/* 🚨 El corazón: fin <= inicio no cubre NINGUNA hora. */
describe('fin anterior o igual al inicio', () => {
  it.each([
    ['14:00', '04:00'],   // el caso real de Demo Company A
    ['18:00', '02:00'],   // cena que cruza medianoche
    ['14:00', '14:00'],   // rango vacío
    ['23:59', '00:00'],
  ])('rechaza %s–%s', (start_time, end_time) => {
    expect(() => validarHorario(base({ start_time, end_time })))
      .toThrow(/antes de empezar/i)
  })

  it('el mensaje dice la consecuencia y la salida', () => {
    try { validarHorario(base({ start_time: '14:00', end_time: '04:00' })) }
    catch (e) {
      expect(e.status).toBe(400)
      expect(e.message).toMatch(/no se podrá cobrar/i)      // la consecuencia
      expect(e.message).toMatch(/medianoche/i)              // qué hacer si de verdad cruza
      expect(e.message).toContain('04:00')                  // el valor que mandó
    }
  })
})

describe('formato de la hora', () => {
  it.each([['24:00'], ['9:00'], ['14:60'], ['2 pm'], ['1400'], [''], [null]])(
    'rechaza %s', (v) => {
      expect(() => validarHorario(base({ end_time: v }))).toThrow(/HH:MM|requeridos/i)
    })

  it.each([['00:00'], ['23:59'], ['09:30']])('acepta %s', (v) => {
    expect(esHora(v)).toBe(true)
  })

  it('minutos desde medianoche', () => {
    expect(aMinutos('00:00')).toBe(0)
    expect(aMinutos('14:30')).toBe(870)
    expect(aMinutos('23:59')).toBe(1439)
  })
})

describe('día de la semana', () => {
  it.each([[0], [3], [6]])('acepta el día %s', (d) => {
    expect(() => validarHorario(base({ day_of_week: d }))).not.toThrow()
  })

  /* Un día fuera de rango tampoco coincide nunca: getUTCDay() solo devuelve
     0–6, así que el renglón quedaría muerto igual que el del 04:00. */
  it.each([[7], [-1], [1.5], ['lunes']])('rechaza el día %s', (d) => {
    expect(() => validarHorario(base({ day_of_week: d }))).toThrow(/día inválido/i)
  })
})

describe('campos requeridos', () => {
  it.each(['service_type_id', 'day_of_week', 'start_time', 'end_time'])(
    'exige %s', (campo) => {
      expect(() => validarHorario(base({ [campo]: null }))).toThrow(/requeridos/i)
    })

  // day_of_week = 0 es domingo, NO es "sin valor"
  it('el día 0 no cuenta como faltante', () => {
    expect(() => validarHorario(base({ day_of_week: 0 }))).not.toThrow()
  })
})
