import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { ipDe, sinPuerto } = require('./ip.js')

/* ─────────────────────────────────────────────────────────────────────────
   🚨 EL BUG QUE ESTO CIERRA (ago-2026)

   Azure App Service escribe el PUERTO en X-Forwarded-For y el navegador usa
   uno distinto en cada conexión. Como la IP se guardaba tal cual, cada
   renovación —cada 5 min— comparaba `187.190.164.48:11474` contra
   `187.190.164.48:11472` y concluía "sesión desde dos orígenes".

   Resultado: la bitácora se llenó de alertas rojas de un solo usuario en una
   sola máquina, y la detección de sesión concurrente quedó inservible.
───────────────────────────────────────────────────────────────────────── */

describe('quitar el puerto', () => {
  // El caso real, tomado de la bitácora.
  it('dos peticiones de la misma máquina dan la MISMA ip', () => {
    expect(sinPuerto('187.190.164.48:11474')).toBe(sinPuerto('187.190.164.48:11472'))
  })

  it('IPv4 con puerto', () => {
    expect(sinPuerto('201.123.122.202:60598')).toBe('201.123.122.202')
  })

  it('IPv4 sin puerto se deja igual', () => {
    expect(sinPuerto('201.123.122.202')).toBe('201.123.122.202')
  })

  // Una IPv6 lleva `:` propios: cortar por el primero la destruiría.
  it('IPv6 sin corchetes se conserva completa', () => {
    expect(sinPuerto('2001:db8::1')).toBe('2001:db8::1')
  })

  it('IPv6 entre corchetes suelta el puerto', () => {
    expect(sinPuerto('[2001:db8::1]:443')).toBe('2001:db8::1')
  })

  it('::1 de local se conserva', () => {
    expect(sinPuerto('::1')).toBe('::1')
  })

  it.each([[''], [null], [undefined], ['   ']])('%s da null', (v) => {
    expect(sinPuerto(v)).toBeNull()
  })
})

describe('ipDe', () => {
  const req = (xff, extra = {}) => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, ...extra })

  it('toma la primera de la cadena de proxies, sin puerto', () => {
    expect(ipDe(req('187.190.164.48:11474, 10.0.0.1:80'))).toBe('187.190.164.48')
  })

  it('sin encabezado cae al socket', () => {
    expect(ipDe(req(null, { socket: { remoteAddress: '10.0.0.5' } }))).toBe('10.0.0.5')
  })

  it('y luego a req.ip', () => {
    expect(ipDe(req(null, { ip: '10.0.0.9' }))).toBe('10.0.0.9')
  })

  it('sin nada devuelve null', () => {
    expect(ipDe(req(null))).toBeNull()
  })

  it('no truena con un request vacío', () => {
    expect(() => ipDe({})).not.toThrow()
    expect(() => ipDe(undefined)).not.toThrow()
  })

  // Un encabezado vacío no debe ganarle al socket.
  it('un x-forwarded-for vacío no tapa al socket', () => {
    expect(ipDe(req('', { socket: { remoteAddress: '10.0.0.5' } }))).toBe('10.0.0.5')
  })
})
