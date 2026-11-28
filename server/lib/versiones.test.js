import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   TERMINALES ATRASADAS.

   🚨 Con service worker, un kiosco puede seguir sirviendo un bundle viejo
   indefinidamente y nadie se entera: la app abre, cobra y se ve normal. Antes
   del worker eso no podía pasar —cada carga bajaba de Azure— así que este
   riesgo NACE con la etapa 4 y hay que verlo desde el primer día.

   No hace falta que el servidor sepa cuál es "la buena": la más nueva que
   reporte cualquier terminal lo es.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { reportar, olvidar } = require('./versiones.js')

const VIEJA = '2026-08-30 09:00'
const NUEVA = '2026-08-31 16:00'

beforeEach(() => { olvidar(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

describe('detectar una terminal atrasada', () => {
  it('la primera que reporta marca la referencia y va al día', () => {
    expect(reportar(NUEVA, 1)).toBeNull()
  })

  it('una que reporta algo anterior queda señalada', () => {
    reportar(NUEVA, 1)
    expect(reportar(VIEJA, 2)).toBe(NUEVA)
  })

  // Dos terminales con la misma versión: ninguna está atrasada
  it('la misma versión no dispara nada', () => {
    reportar(NUEVA, 1)
    expect(reportar(NUEVA, 2)).toBeNull()
  })

  /* Tras un despliegue, la PRIMERA en actualizarse mueve la referencia. Así se
     recalibra sola: nadie tiene que decirle al servidor cuál es la vigente. */
  it('una versión más nueva se vuelve la referencia', () => {
    reportar(VIEJA, 1)
    expect(reportar(NUEVA, 2)).toBeNull()
    expect(reportar(VIEJA, 1)).toBe(NUEVA)
  })

  it('avisa en consola, que es donde se vigila', () => {
    reportar(NUEVA, 1)
    reportar(VIEJA, 7)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('unidad 7'))
  })
})

/* Lo manda un encabezado HTTP: puede llegar cualquier cosa, y esto no debe
   tumbar la descarga de la copia — sin copia la terminal no cobra sin red. */
describe('lo que llega por la red no se cree', () => {
  it.each([[''], ['   '], [undefined], [null], [42], [{}], [['x']]])(
    'un valor inservible (%s) se ignora', (v) => {
      expect(reportar(v, 1)).toBeNull()
    })

  it('un encabezado inservible no borra la referencia', () => {
    reportar(NUEVA, 1)
    reportar('', 2)
    expect(reportar(VIEJA, 3)).toBe(NUEVA)
  })

  // Entra en un log: no puede desbordarlo
  it('un valor larguísimo se recorta', () => {
    expect(reportar('x'.repeat(500), 1)).toBeNull()
    expect(reportar(VIEJA, 2)).toHaveLength(32)
  })
})
