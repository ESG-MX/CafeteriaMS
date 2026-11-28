import { describe, it, expect } from 'vitest'
import {
  TIMEOUT_COBRO, TIMEOUT_GENERAL,
  esFalloDeRed, esTimeout, mensajeDeFallo, estadoDe, ESTADOS, centralNoRespondio, hayEnlace,
  MENSAJE_SIN_RED,
} from './conexion.js'

/* ─────────────────────────────────────────────────────────────────────────
   OPERACIÓN CON RED DEGRADADA.

   El 27-ago-2026 Demo Company A operó con enlace malo y la caja se quedó esperando:
   axios no tenía timeout (default 0 = INFINITO). Lo que se defiende aquí:

   1. El cobro no espera más de lo que una fila tolera.
   2. Lo lento no se confunde con lo caído a la hora de hablarle al cajero.
   3. 🚨 Un timeout NO se reporta como fallo: la petición pudo haber llegado.
───────────────────────────────────────────────────────────────────────── */

// Cómo llegan de axios
const timeout   = { code: 'ECONNABORTED', message: 'timeout of 2500ms exceeded' }
const sinRed    = { message: 'Network Error' }
const rechazo   = { response: { status: 400, data: { error: 'Límite diario alcanzado (1)' } } }
const servidor  = { response: { status: 500, data: { error: 'Boom' } } }

describe('umbrales', () => {
  /* Corto para el cobro, generoso para lo demás: con 2.5 s globales se
     romperían el Excel de facturación del mes y la carga de 200 empleados. */
  it('el cobro espera mucho menos que el resto', () => {
    expect(TIMEOUT_COBRO).toBeLessThan(TIMEOUT_GENERAL)
  })

  it('ninguno es cero — cero significa esperar para siempre', () => {
    expect(TIMEOUT_COBRO).toBeGreaterThan(0)
    expect(TIMEOUT_GENERAL).toBeGreaterThan(0)
  })

  // Suficiente para una red sana, poco para que alguien formado lo note
  it('el del cobro está en el rango que una fila tolera', () => {
    expect(TIMEOUT_COBRO).toBeGreaterThanOrEqual(1500)
    expect(TIMEOUT_COBRO).toBeLessThanOrEqual(5000)
  })
})

describe('de qué tipo fue el fallo', () => {
  it.each([[timeout], [sinRed]])('sin respuesta = fallo de red', (e) => {
    expect(esFalloDeRed(e)).toBe(true)
  })

  /* Un rechazo de negocio NO es un problema de red: se le dice al empleado
     ("límite alcanzado"), no al cajero ("revisa el enlace"). */
  it.each([[rechazo], [servidor]])('con respuesta del servidor NO es de red', (e) => {
    expect(esFalloDeRed(e)).toBe(false)
  })

  it('distingue el timeout de la ausencia de red', () => {
    expect(esTimeout(timeout)).toBe(true)
    expect(esTimeout(sinRed)).toBe(false)
  })

  it.each([[null], [undefined]])('un error vacío (%s) no truena', (e) => {
    expect(() => esFalloDeRed(e)).not.toThrow()
    expect(esFalloDeRed(e)).toBe(false)
  })
})

describe('qué se le dice al cajero', () => {
  /* 🚨 El mensaje del timeout no afirma que falló. La petición pudo llegar y
     el consumo pudo registrarse; decir "no se cobró" empuja a cobrar de nuevo
     con la idea de que la primera no contó. */
  it('el timeout NO promete que el cobro falló', () => {
    const m = mensajeDeFallo(timeout)
    expect(m).toMatch(/no se pudo confirmar/i)
    expect(m).not.toMatch(/no se (cobr|registr)/i)
  })

  it('el timeout dice que reintentar es seguro', () => {
    expect(mensajeDeFallo(timeout)).toMatch(/lo detecta|detecta/i)
  })

  it('sin red manda a revisar el enlace, no los permisos', () => {
    expect(mensajeDeFallo(sinRed)).toMatch(/enlace|conexión/i)
  })

  // El motivo de negocio se respeta tal cual: es el que el empleado necesita oír
  it('un rechazo del servidor conserva su motivo', () => {
    expect(mensajeDeFallo(rechazo)).toBe('Límite diario alcanzado (1)')
  })

  it('siempre devuelve algo legible', () => {
    expect(mensajeDeFallo({})).toBeTruthy()
    expect(mensajeDeFallo(null)).toBeTruthy()
  })
})

describe('estado de conexión', () => {
  it('rápido y con respuesta = en línea', () => {
    expect(estadoDe({ ok: true, ms: 120 })).toBe(ESTADOS.linea)
  })

  /* Si la central tarda más de lo que el cobro está dispuesto a esperar, el
     indicador ya debe avisarlo: son el mismo umbral a propósito. */
  it('lento pero vivo = degradado', () => {
    expect(estadoDe({ ok: true, ms: TIMEOUT_COBRO + 1 })).toBe(ESTADOS.degradado)
    expect(estadoDe({ ok: true, ms: TIMEOUT_COBRO })).toBe(ESTADOS.degradado)
  })

  it('sin respuesta = sin servicio', () => {
    expect(estadoDe({ ok: false, ms: 0 })).toBe(ESTADOS.sinServicio)
    // Aunque la sonda "tarde poco" en fallar
    expect(estadoDe({ ok: false, ms: 5 })).toBe(ESTADOS.sinServicio)
  })

  it('los tres estados tienen etiqueta y color', () => {
    for (const [clave, e] of Object.entries(ESTADOS)) {
      expect(e.etiqueta, clave).toBeTruthy()
      expect(e.color, clave).toBeTruthy()
    }
  })
})

/* ── ¿LA CENTRAL LLEGÓ A PROCESAR EL COBRO? ───────────────────────────────
   La pregunta NO es "¿hubo respuesta?". Un 503 de Azure —el App Service
   detenido o reiniciándose— es una respuesta, así que `esFalloDeRed` da false;
   pero el cobro no se evaluó ni se registró. Para quien está en la fila es
   idéntico a que no hubiera red, y la terminal tiene que poder cobrar contra
   su copia local en vez de mandar a la gente sin comer.

   🚨 El 500 queda FUERA a propósito: ahí el servidor sí atendió y su código
   falló. Cobrar en local taparía un defecto real, y encima registraría algo
   que la central pudo haber rechazado por regla.                            */
describe('cuándo la central no llegó a procesar', () => {
  const conCodigo = (status) => ({ response: { status, data: {} } })

  it('sin red y timeout cuentan', () => {
    expect(centralNoRespondio(sinRed)).toBe(true)
    expect(centralNoRespondio(timeout)).toBe(true)
  })

  // Azure: 502/504 puerta de enlace, 503 sitio detenido
  it.each([[502], [503], [504]])('un %s de puerta de enlace cuenta', (c) => {
    expect(centralNoRespondio(conCodigo(c))).toBe(true)
  })

  it('un 500 NO cuenta: el servidor atendió y falló su código', () => {
    expect(centralNoRespondio(conCodigo(500))).toBe(false)
  })

  // Un rechazo de negocio se contesta y hay que mostrarlo, no cobrar en local
  it.each([[400], [401], [403], [409]])('un %s tampoco', (c) => {
    expect(centralNoRespondio(conCodigo(c))).toBe(false)
  })
})

describe('qué se le dice al cajero con la central caída', () => {
  /* Una puerta de enlace caída responde HTML, no el JSON de la app: sin regla
     propia el mensaje era "Error al procesar el cobro", que suena a dato mal
     tecleado y manda a revisar el lugar equivocado. */
  it('un 503 no se reporta como error del cobro', () => {
    const msg = mensajeDeFallo({ response: { status: 503, data: '<html>503</html>' } })
    expect(msg).toMatch(/central no está respondiendo/i)
    expect(msg).toMatch(/guardando en esta terminal/i)
  })

  // El rechazo de negocio conserva su motivo: es lo que el cajero debe leer
  it('un 409 sigue diciendo lo que dijo el servidor', () => {
    expect(mensajeDeFallo({ response: { status: 409, data: { error: 'Compra duplicada' } } }))
      .toBe('Compra duplicada')
  })
})

/* 🚨 "Hay enlace" NO es "en línea". La cola de cobros solo subía con el enlace
   perfecto, así que una unidad en `degradado` —la central contesta, tarda—
   acumulaba cobros que solo existen en esa máquina sin intentar subirlos ni
   una vez. Y un enlace lento puede durar días. */
describe('hay enlace para el trabajo de fondo', () => {
  it('con la red lenta SÍ hay enlace: la cola debe drenar', () => {
    expect(hayEnlace(ESTADOS.degradado)).toBe(true)
    expect(hayEnlace(ESTADOS.linea)).toBe(true)
  })

  it('sin servicio no hay enlace', () => {
    expect(hayEnlace(ESTADOS.sinServicio)).toBe(false)
  })

  /* Antes de la primera medición no hay estado, y ahí se asume que SÍ hay
     enlace. Es deliberado, y solo se sostiene porque esto es trabajo de FONDO:
     intentar y fallar es gratis —`sincronizar` se detiene sola al primer
     'esperar'—, mientras que asumir lo contrario dejaría la cola sin drenar
     justo en el arranque, que es cuando más cobros viejos puede haber.
     ⛔ En el camino del COBRO ese optimismo sería inaceptable; por eso ese
     camino no usa esta función. */
  it('sin estado se intenta igual: el trabajo de fondo es optimista', () => {
    expect(hayEnlace(undefined)).toBe(true)
    expect(hayEnlace(null)).toBe(true)
  })

  /* ⚠️ El camino del COBRO no puede usar esto: ahí `degradado` es tan malo
     como caído porque hay alguien formado esperando. El umbral del cobro
     sigue siendo el mismo que el del sondeo. */
  it('el cobro conserva su propio criterio', () => {
    expect(estadoDe({ ok: true, ms: TIMEOUT_COBRO })).toBe(ESTADOS.degradado)
  })
})

/* El lector de huella dice este mismo aviso cuando no tiene con qué identificar
   sin red: la constante no debe cambiar lo que el cajero ya leía. */
describe('MENSAJE_SIN_RED', () => {
  it('es el texto de siempre y es lo que devuelve un fallo de red', () => {
    expect(MENSAJE_SIN_RED).toBe('Sin conexión con la central. Revisa el enlace de la unidad.')
    expect(mensajeDeFallo({ message: 'Network Error' })).toBe(MENSAJE_SIN_RED)
  })
})
