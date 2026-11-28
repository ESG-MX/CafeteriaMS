import { describe, it, expect, beforeEach } from 'vitest'
import {
  cuentaComoProceso, iniciarProceso, terminarProceso, hayProcesoEnCurso, TTL_MS, _reiniciar,
} from './procesosEnCurso.js'

/* ─────────────────────────────────────────────────────────────────────────
   ¿HAY ALGO EN CURSO? — lo que una recarga no debe interrumpir.
───────────────────────────────────────────────────────────────────────── */

beforeEach(() => _reiniciar())
const T0 = 1_800_000_000_000

describe('qué cuenta como proceso', () => {
  it.each(['post', 'POST', 'put', 'patch', 'delete', 'Delete'])('un %s modifica datos: cuenta', (m) => {
    expect(cuentaComoProceso({ method: m })).toBe(true)
  })

  it.each(['get', 'GET', 'head', 'options', undefined])('una lectura (%s) no cuenta', (m) => {
    expect(cuentaComoProceso({ method: m })).toBe(false)
  })

  it('🚨 una DESCARGA sí cuenta: recargar a media descarga de un Excel la aborta', () => {
    expect(cuentaComoProceso({ method: 'get', responseType: 'blob' })).toBe(true)
  })

  it('una lectura con otro tipo de respuesta no cuenta', () => {
    expect(cuentaComoProceso({ method: 'get', responseType: 'json' })).toBe(false)
  })

  it('sin configuración no cuenta (no truena)', () => {
    expect(cuentaComoProceso(undefined)).toBe(false)
    expect(cuentaComoProceso(null)).toBe(false)
  })
})

describe('contar lo que está en vuelo', () => {
  it('sin nada en vuelo no hay proceso', () => {
    expect(hayProcesoEnCurso(T0)).toBe(false)
  })

  it('hay proceso mientras no termine, y deja de haberlo al terminar', () => {
    const id = iniciarProceso(T0)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(true)
    terminarProceso(id)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(false)
  })

  it('con varios en vuelo, basta uno para esperar', () => {
    const a = iniciarProceso(T0)
    const b = iniciarProceso(T0)
    terminarProceso(a)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(true)
    terminarProceso(b)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(false)
  })

  it('terminar dos veces o con un id desconocido no truena ni resta de más', () => {
    const a = iniciarProceso(T0)
    const b = iniciarProceso(T0)
    terminarProceso(a)
    terminarProceso(a)
    terminarProceso(undefined)
    terminarProceso(null)
    terminarProceso(999)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(true)   // b sigue vivo
    terminarProceso(b)
    expect(hayProcesoEnCurso(T0 + 1000)).toBe(false)
  })

  it('🚨 una petición colgada caduca: no bloquea las actualizaciones para siempre', () => {
    iniciarProceso(T0)
    expect(hayProcesoEnCurso(T0 + TTL_MS)).toBe(true)        // justo en el límite, aún cuenta
    expect(hayProcesoEnCurso(T0 + TTL_MS + 1)).toBe(false)   // pasado el tope, se descarta
  })

  it('al caducar una, las demás siguen contando', () => {
    iniciarProceso(T0)
    iniciarProceso(T0 + TTL_MS)
    expect(hayProcesoEnCurso(T0 + TTL_MS + 1)).toBe(true)
  })

  it('los identificadores no se repiten', () => {
    const ids = new Set([iniciarProceso(T0), iniciarProceso(T0), iniciarProceso(T0)])
    expect(ids.size).toBe(3)
  })
})
