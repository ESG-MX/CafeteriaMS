import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const totp = require('./totp.js')

/* ─────────────────────────────────────────────────────────────────────────
   TOTP — se implementó sin dependencia, así que se VERIFICA contra los
   vectores de prueba OFICIALES del RFC (4648 para base32, 6238 para TOTP).

   Es lo que hace defendible no traer una librería: no es criptografía
   inventada, es un algoritmo publicado con respuestas conocidas. Si algo de
   esto falla, las apps autenticadoras no van a generar el mismo código y el
   usuario quedaría fuera sin explicación.
───────────────────────────────────────────────────────────────────────── */

// RFC 4648 §10 — vectores de prueba de base32.
describe('base32 (RFC 4648)', () => {
  const VECTORES = [
    ['', ''],
    ['f', 'MY======'],
    ['fo', 'MZXQ===='],
    ['foo', 'MZXW6==='],
    ['foob', 'MZXW6YQ='],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI======'],
  ]

  it.each(VECTORES)('codifica "%s"', (texto, esperado) => {
    expect(totp.aBase32(Buffer.from(texto))).toBe(esperado)
  })

  it.each(VECTORES)('decodifica de vuelta "%s"', (texto, base32) => {
    expect(totp.deBase32(base32).toString()).toBe(texto)
  })

  // La gente teclea el secreto a mano cuando no puede escanear el QR.
  it('tolera minúsculas, espacios y guiones', () => {
    expect(totp.deBase32('mzxw 6ytb-oi======').toString()).toBe('foobar')
  })

  it('rechaza un carácter fuera del alfabeto', () => {
    expect(() => totp.deBase32('MZXW6YT1')).toThrow(/inválido/i)
  })
})

/* RFC 6238 Apéndice B. El secreto es el ASCII "12345678901234567890" y los
   códigos están publicados a 8 dígitos. */
describe('TOTP (RFC 6238)', () => {
  const SECRETO = totp.aBase32(Buffer.from('12345678901234567890'))
  const paso = (t) => Math.floor(t / totp.PASO)

  const VECTORES = [
    [59,          '94287082'],
    [1111111109,  '07081804'],
    [1111111111,  '14050471'],
    [1234567890,  '89005924'],
    [2000000000,  '69279037'],
    [20000000000, '65353130'],   // 🚨 pasa de 2^32: verifica el contador de 64 bits
  ]

  it.each(VECTORES)('t=%i genera %s', (t, esperado) => {
    expect(totp.codigoEn(SECRETO, paso(t), 8)).toBe(esperado)
  })

  it('nuestros códigos son de 6 dígitos', () => {
    expect(totp.codigoEn(SECRETO, paso(59))).toHaveLength(6)
  })
})

describe('verificación', () => {
  const SECRETO = totp.generarSecreto()
  const AHORA   = 1_700_000_000_000            // fijo: no se usa el reloj real
  const enPaso  = (d = 0) => totp.codigoEn(SECRETO, Math.floor(AHORA / 1000 / totp.PASO) + d)

  it('acepta el código del momento', () => {
    expect(totp.verificar(SECRETO, enPaso(), { ahora: AHORA }).ok).toBe(true)
  })

  // El reloj del teléfono se desfasa; ±1 paso es la tolerancia estándar.
  it('tolera un paso de desfase en ambos sentidos', () => {
    expect(totp.verificar(SECRETO, enPaso(-1), { ahora: AHORA }).ok).toBe(true)
    expect(totp.verificar(SECRETO, enPaso(+1), { ahora: AHORA }).ok).toBe(true)
  })

  it('no acepta más allá de la ventana', () => {
    expect(totp.verificar(SECRETO, enPaso(-2), { ahora: AHORA }).ok).toBe(false)
    expect(totp.verificar(SECRETO, enPaso(+2), { ahora: AHORA }).ok).toBe(false)
  })

  /* 🚨 Sin esto, un código visto por encima del hombro sirve 30-90 s. Se guarda
     el paso usado y no se vuelve a aceptar ese ni ninguno anterior. */
  it('un código no se puede reusar', () => {
    const codigo = enPaso()
    const { ok, paso } = totp.verificar(SECRETO, codigo, { ahora: AHORA })
    expect(ok).toBe(true)
    expect(totp.verificar(SECRETO, codigo, { ahora: AHORA, ultimoPaso: paso }).ok).toBe(false)
  })

  it('tampoco se acepta un paso anterior al ya usado', () => {
    const usado = Math.floor(AHORA / 1000 / totp.PASO)
    expect(totp.verificar(SECRETO, enPaso(-1), { ahora: AHORA, ultimoPaso: usado }).ok).toBe(false)
  })

  it('el siguiente paso sí entra', () => {
    const usado = Math.floor(AHORA / 1000 / totp.PASO) - 1
    expect(totp.verificar(SECRETO, enPaso(), { ahora: AHORA, ultimoPaso: usado }).ok).toBe(true)
  })

  it.each([['', 'vacío'], ['12345', 'corto'], ['1234567', 'largo'], ['abcdef', 'no numérico'],
           [null, 'nulo'], [undefined, 'ausente']])(
    'rechaza un código %s (%s)', (codigo) => {
      expect(totp.verificar(SECRETO, codigo, { ahora: AHORA }).ok).toBe(false)
    })

  it('un secreto distinto no valida', () => {
    expect(totp.verificar(totp.generarSecreto(), enPaso(), { ahora: AHORA }).ok).toBe(false)
  })
})

describe('secreto y QR', () => {
  it('el secreto es de 160 bits, como pide el RFC', () => {
    expect(totp.deBase32(totp.generarSecreto())).toHaveLength(20)
  })

  it('dos secretos no se repiten', () => {
    const s = new Set(Array.from({ length: 50 }, () => totp.generarSecreto()))
    expect(s.size).toBe(50)
  })

  it('la URI trae lo que las apps necesitan', () => {
    const uri = totp.uriOtpauth({ secreto: 'MZXW6YTB', cuenta: 'ana@operador.com' })
    expect(uri).toMatch(/^otpauth:\/\/totp\//)
    expect(uri).toContain('secret=MZXW6YTB')
    expect(uri).toContain('issuer=CafeteriaMS')
    expect(uri).toContain('period=30')
  })

  // El relleno del base32 rompe a algunas apps al escanear.
  it('la URI va sin el relleno "="', () => {
    expect(totp.uriOtpauth({ secreto: 'MY======', cuenta: 'x' })).toContain('secret=MY&')
  })

  it('escapa el correo en la etiqueta', () => {
    expect(totp.uriOtpauth({ secreto: 'MY', cuenta: 'a b@c.com' })).toContain('a%20b%40c.com')
  })
})
