import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   EL RELOJ DEL DISPOSITIVO.

   Cuando algo se captura sin enlace, el único testigo de cuándo ocurrió es el
   reloj del aparato — y no hay forma de verificarlo. Estas reglas deciden
   cuándo se le cree.

   Lo que está en juego no es cosmético: si a un cobro encolado se le cree una
   fecha de hace tres semanas, entra dentro de un mes YA FACTURADO y cambia por
   detrás un documento que el cliente firmó.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { fechaValida, desfaseGrande, dentroDeVentana, momentoDeCaptura } =
  require('./capturaOffline.js')

const AHORA = new Date('2026-08-28T18:00:00Z').getTime()
const haceMinutos = (m) => new Date(AHORA - m * 60_000).toISOString()
const haceDias    = (d) => new Date(AHORA - d * 86_400_000).toISOString()
const VENTANA = { atrasDias: 7, adelanteMin: 5 }

describe('fechaValida: nada que no sea una fecha real', () => {
  it('acepta ISO, milisegundos y un Date', () => {
    expect(fechaValida('2026-08-28T18:00:00Z')).toBeInstanceOf(Date)
    expect(fechaValida(AHORA)).toBeInstanceOf(Date)
    expect(fechaValida(new Date(AHORA))).toBeInstanceOf(Date)
  })

  // Un reloj de kiosco puede mandar cualquier cosa; nada de eso es una fecha
  it.each([[''], ['ayer'], [null], [undefined], [{}], [[]], [NaN], [new Date('x')]])(
    'rechaza %s', (v) => expect(fechaValida(v)).toBeNull())
})

describe('dentroDeVentana: hasta dónde se le cree al aparato', () => {
  it('un corte de unas horas es creíble', () => {
    expect(dentroDeVentana(haceMinutos(90), VENTANA, AHORA)).toBe(true)
  })

  /* 🚨 El tope hacia atrás es lo que impide que una cola atorada inserte
     dentro de un periodo ya facturado. */
  it('una captura de hace tres semanas NO', () => {
    expect(dentroDeVentana(haceDias(21), VENTANA, AHORA)).toBe(false)
  })

  it('el borde de la ventana entra', () => {
    expect(dentroDeVentana(haceDias(7), VENTANA, AHORA)).toBe(true)
    expect(dentroDeVentana(haceDias(7.01), VENTANA, AHORA)).toBe(false)
  })

  /* Hacia adelante casi no se tolera: un aparato adelantado empujaría el cobro
     al día siguiente, donde el límite diario de esa persona sigue intacto. */
  it('un reloj adelantado unos minutos se tolera; un día no', () => {
    expect(dentroDeVentana(haceMinutos(-3), VENTANA, AHORA)).toBe(true)
    expect(dentroDeVentana(haceMinutos(-60), VENTANA, AHORA)).toBe(false)
  })

  it('sin fecha no hay ventana que valga', () => {
    expect(dentroDeVentana(null, VENTANA, AHORA)).toBe(false)
  })
})

describe('momentoDeCaptura: lo que acaba guardándose', () => {
  it('devuelve la fecha cuando es usable', () => {
    expect(momentoDeCaptura(haceMinutos(30), VENTANA, AHORA).getTime())
      .toBe(AHORA - 30 * 60_000)
  })

  /* Fuera de ventana da null, no un error: quien llama registra la fila con la
     fecha de hoy. Perder el cobro sería peor que fecharlo mal. */
  it('fuera de ventana o inválida devuelve null', () => {
    expect(momentoDeCaptura(haceDias(30), VENTANA, AHORA)).toBeNull()
    expect(momentoDeCaptura('ayer', VENTANA, AHORA)).toBeNull()
    expect(momentoDeCaptura(undefined, VENTANA, AHORA)).toBeNull()
  })
})

/* Informativo, no bloqueante: marca lo subido a destiempo. Lo usa la recepción
   de charolas, que antes tenía su propia copia de esta misma regla. */
describe('desfaseGrande', () => {
  it('avisa solo cuando el aparato y el servidor se separan de más', () => {
    expect(desfaseGrande(haceMinutos(10), 60, AHORA)).toBe(false)
    expect(desfaseGrande(haceMinutos(180), 60, AHORA)).toBe(true)
  })

  // Adelantado también cuenta: es la misma señal de reloj desajustado
  it('mide la separación en los dos sentidos', () => {
    expect(desfaseGrande(haceMinutos(-180), 60, AHORA)).toBe(true)
  })

  it('sin fecha no avisa nada', () => {
    expect(desfaseGrande(null, 60, AHORA)).toBe(false)
  })
})
