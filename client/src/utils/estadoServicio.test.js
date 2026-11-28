import { describe, it, expect, beforeEach } from 'vitest'
import {
  ESTADO, MENSAJES, clasificarFallo, muestraAvisoServicio, estadoActual,
  alCambiarEstado, registrarFallo, registrarExito, _reiniciar, INTERVALO_SONDA_MS,
} from './estadoServicio.js'

/* ─────────────────────────────────────────────────────────────────────────
   ¿EL SISTEMA ESTÁ CONTESTANDO? — qué cuenta como "se está actualizando".
───────────────────────────────────────────────────────────────────────── */

const conRespuesta = (status, extra = {}) => ({ response: { status }, ...extra })
const sinRespuesta = (extra = {}) => ({ message: 'Network Error', code: 'ERR_NETWORK', ...extra })

beforeEach(() => _reiniciar())

describe('clasificarFallo', () => {
  it.each([502, 503, 504])('un %i es "actualizando": el servidor se está reiniciando', (s) => {
    expect(clasificarFallo(conRespuesta(s))).toBe(ESTADO.actualizando)
  })

  it.each([400, 401, 403, 404, 409, 500])('un %i NO cuenta: el servidor contestó', (s) => {
    expect(clasificarFallo(conRespuesta(s))).toBe(null)
  })

  it('sin respuesta y sin ser timeout es "sin conexión"', () => {
    expect(clasificarFallo(sinRespuesta())).toBe(ESTADO.sinConexion)
  })

  it('🚨 un TIMEOUT no cuenta: un Excel largo no es un sistema caído', () => {
    expect(clasificarFallo(sinRespuesta({ code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }))).toBe(null)
    expect(clasificarFallo(sinRespuesta({ code: undefined, message: 'timeout exceeded' }))).toBe(null)
  })

  it('una petición cancelada a propósito no cuenta', () => {
    expect(clasificarFallo(sinRespuesta({ code: 'ERR_CANCELED', message: 'canceled' }))).toBe(null)
    expect(clasificarFallo(sinRespuesta({ name: 'CanceledError', code: undefined }))).toBe(null)
  })

  it('nada o basura no cuenta', () => {
    expect(clasificarFallo(null)).toBe(null)
    expect(clasificarFallo(undefined)).toBe(null)
  })
})

describe('el estado y sus avisos', () => {
  it('arranca en ok', () => {
    expect(estadoActual()).toBe(ESTADO.ok)
  })

  it('un 503 lo pone en "actualizando" y una respuesta posterior lo quita', () => {
    registrarFallo(conRespuesta(503), 1000)
    expect(estadoActual()).toBe(ESTADO.actualizando)
    registrarExito(2000)
    expect(estadoActual()).toBe(ESTADO.ok)
  })

  it('🚨 una respuesta que SALIÓ antes del fallo no apaga el aviso (rezagada)', () => {
    registrarFallo(conRespuesta(503), 1000)
    registrarExito(900)           // salió a las 900, antes del fallo de las 1000
    expect(estadoActual()).toBe(ESTADO.actualizando)
    registrarExito(1001)          // salió después: ahora sí volvió
    expect(estadoActual()).toBe(ESTADO.ok)
  })

  it('un error de negocio (500, 401…) cuenta como "el servidor está vivo" y quita el aviso', () => {
    registrarFallo(conRespuesta(503), 1000)
    registrarFallo(conRespuesta(500, { config: { __t0: 2000 } }), 2000)
    expect(estadoActual()).toBe(ESTADO.ok)
  })

  it('un timeout o una cancelación NO cambian el estado, ni a mal ni a bien', () => {
    registrarFallo(sinRespuesta({ code: 'ECONNABORTED', message: 'timeout' }), 1000)
    expect(estadoActual()).toBe(ESTADO.ok)
    registrarFallo(conRespuesta(503), 2000)
    registrarFallo(sinRespuesta({ code: 'ECONNABORTED', message: 'timeout' }), 3000)
    expect(estadoActual()).toBe(ESTADO.actualizando)
  })

  it('pasar de "sin conexión" a "actualizando" cambia el mensaje', () => {
    registrarFallo(sinRespuesta(), 1000)
    expect(estadoActual()).toBe(ESTADO.sinConexion)
    registrarFallo(conRespuesta(502), 2000)
    expect(estadoActual()).toBe(ESTADO.actualizando)
  })

  it('los oyentes reciben el estado al suscribirse y UNA vez por cambio real', () => {
    const vistos = []
    const baja = alCambiarEstado(e => vistos.push(e))
    expect(vistos).toEqual([ESTADO.ok])
    registrarFallo(conRespuesta(503), 1000)
    registrarFallo(conRespuesta(504), 1100)   // sigue "actualizando": no repite
    registrarExito(1200)
    registrarExito(1300)                       // ya estaba ok: no repite
    expect(vistos).toEqual([ESTADO.ok, ESTADO.actualizando, ESTADO.ok])
    baja()
    registrarFallo(conRespuesta(503), 1400)
    expect(vistos).toHaveLength(3)
  })
})

describe('qué pantallas llevan el aviso', () => {
  it('Scanner y POS ya tienen su propio indicador de conexión: no lo repiten', () => {
    expect(muestraAvisoServicio('/scanner')).toBe(false)
    expect(muestraAvisoServicio('/pos')).toBe(false)
  })

  it('el resto de las pantallas sí', () => {
    for (const p of ['/dashboard', '/comandas', '/cocina', '/vales', '/employees', '/historial-comandas', '/']) {
      expect(muestraAvisoServicio(p)).toBe(true)
    }
  })

  it('una ruta que solo EMPIEZA parecido no se confunde (/posiciones no es /pos)', () => {
    expect(muestraAvisoServicio('/posiciones')).toBe(true)
  })
})

describe('mensajes y sonda', () => {
  it('hay un mensaje para cada estado con aviso', () => {
    expect(MENSAJES[ESTADO.actualizando]).toMatch(/actualizando/i)
    expect(MENSAJES[ESTADO.sinConexion]).toMatch(/conexi[oó]n/i)
    expect(MENSAJES[ESTADO.ok]).toBeUndefined()
  })

  it('el mensaje de actualización tranquiliza sobre lo capturado', () => {
    expect(MENSAJES[ESTADO.actualizando]).toMatch(/no se pierde/i)
  })

  it('la sonda no es tan frecuente que estorbe ni tan lenta que el aviso se quede de más', () => {
    expect(INTERVALO_SONDA_MS).toBeGreaterThanOrEqual(5_000)
    expect(INTERVALO_SONDA_MS).toBeLessThanOrEqual(30_000)
  })
})
