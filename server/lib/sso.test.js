import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const sso = require('./sso.js')

/* ─────────────────────────────────────────────────────────────────────────
   SSO con Entra ID. Lo que se prueba es la lectura del id_token, que es donde
   se decide EN QUÉ identidad confiar. El intercambio de código no se simula:
   es una llamada HTTP a Microsoft.
───────────────────────────────────────────────────────────────────────── */

const TENANT = 'aaaaaaaa-1111-2222-3333-bbbbbbbbbbbb'
const CLIENT = 'cccccccc-4444-5555-6666-dddddddddddd'

const idToken = (claims) => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  return `${b64({ alg: 'RS256' })}.${b64(claims)}.firma`
}

const claims = (extra = {}) => ({
  aud: CLIENT,
  iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
  exp: Math.floor(Date.now() / 1000) + 600,
  email: 'Ana.Ruiz@cafeteria.example',
  name: 'Ana Ruiz',
  nonce: 'n1',
  ...extra,
})

beforeEach(() => {
  process.env.AZURE_TENANT_ID = TENANT
  process.env.AZURE_CLIENT_ID = CLIENT
  process.env.AZURE_CLIENT_SECRET = 'secreto'
})
afterEach(() => {
  delete process.env.AZURE_TENANT_ID
  delete process.env.AZURE_CLIENT_ID
  delete process.env.AZURE_CLIENT_SECRET
  delete process.env.AZURE_REDIRECT_URI
})

describe('configuración', () => {
  it('con las tres variables queda habilitado', () => {
    expect(sso.configurado()).toBe(true)
  })

  // Sin configurar, el login no ofrece la opción en vez de fallar al usarla.
  it.each(['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'])(
    'sin %s queda deshabilitado', (v) => {
      delete process.env[v]
      expect(sso.configurado()).toBe(false)
    })
})

describe('URL de autorización', () => {
  const req = { protocol: 'https', headers: {}, get: () => 'cms-pruebas.azurewebsites.net' }

  it('apunta al tenant y pide los datos de identidad', () => {
    const url = sso.urlAutorizacion(req, { state: 's', nonce: 'n' })
    expect(url).toContain(`/${TENANT}/oauth2/v2.0/authorize`)
    expect(url).toContain('response_type=code')
    expect(url).toContain('scope=openid+profile+email')
  })

  it('lleva state y nonce', () => {
    const url = sso.urlAutorizacion(req, { state: 'abc', nonce: 'xyz' })
    expect(url).toContain('state=abc')
    expect(url).toContain('nonce=xyz')
  })

  // Debe coincidir EXACTO con la registrada en Azure o Microsoft la rechaza.
  it('la URI de redirección se deriva del host', () => {
    expect(sso.redirectUri(req)).toBe('https://cms-pruebas.azurewebsites.net/api/auth/sso/callback')
  })

  it('respeta AZURE_REDIRECT_URI si se define', () => {
    process.env.AZURE_REDIRECT_URI = 'https://otro/cb'
    expect(sso.redirectUri(req)).toBe('https://otro/cb')
  })

  it('usa x-forwarded-proto detrás del proxy de App Service', () => {
    const r = { protocol: 'http', headers: { 'x-forwarded-proto': 'https' }, get: () => 'x.com' }
    expect(sso.redirectUri(r)).toMatch(/^https:/)
  })
})

describe('lectura del id_token', () => {
  const leer = (extra, nonce = 'n1') => sso.leerIdToken(idToken(claims(extra)), { nonce })

  it('devuelve el correo en minúsculas', () => {
    expect(leer().correo).toBe('ana.ruiz@cafeteria.example')
  })

  it('devuelve el nombre', () => {
    expect(leer().nombre).toBe('Ana Ruiz')
  })

  // Sin el claim `email`, Entra manda la identidad en preferred_username.
  it('cae en preferred_username si no hay email', () => {
    expect(leer({ email: undefined, preferred_username: 'luis@cafeteria.example' }).correo)
      .toBe('luis@cafeteria.example')
  })

  it('sin ningún correo falla claro', () => {
    expect(() => leer({ email: undefined })).toThrow(/no devolvió un correo/i)
  })

  /* Los cuatro controles que TLS no cubre. Sin ellos, un token legítimo de otra
     aplicación o de otro tenant serviría para entrar aquí. */
  it('rechaza un token emitido para otra aplicación', () => {
    expect(() => leer({ aud: 'otra-app' })).toThrow(/no es para esta aplicación/i)
  })

  it('rechaza un token de otro tenant', () => {
    expect(() => leer({ iss: 'https://login.microsoftonline.com/otro/v2.0' }))
      .toThrow(/no es de este tenant/i)
  })

  it('rechaza un token caducado', () => {
    expect(() => leer({ exp: Math.floor(Date.now() / 1000) - 10 })).toThrow(/caducó/i)
  })

  /* El nonce ata la respuesta a ESTA solicitud: sin él, una respuesta capturada
     antes se podría reinyectar. */
  it('rechaza un nonce que no corresponde', () => {
    expect(() => leer({}, 'otro')).toThrow(/no corresponde/i)
  })

  it.each([['', 'vacío'], ['a.b', 'incompleto'], ['no-es-jwt', 'sin puntos']])(
    'rechaza un token %s (%s)', (t) => {
      expect(() => sso.leerIdToken(t, {})).toThrow(/malformada/i)
    })

  it('rechaza un cuerpo ilegible', () => {
    expect(() => sso.leerIdToken('aaa.@@@.ccc', {})).toThrow(/ilegible|malformada/i)
  })

  // 🔒 El nonce es obligatorio: si faltara, la comprobación se saltaría en silencio.
  it('sin nonce esperado NO se acepta la identidad', () => {
    expect(() => sso.leerIdToken(idToken(claims({})), {})).toThrow(/no corresponde a esta solicitud/i)
    expect(() => sso.leerIdToken(idToken(claims({})), { nonce: '' })).toThrow(/no corresponde a esta solicitud/i)
  })
})

describe('nonce', () => {
  it('no se repite', () => {
    const s = new Set(Array.from({ length: 100 }, sso.nuevoNonce))
    expect(s.size).toBe(100)
  })
})
