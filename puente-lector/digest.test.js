import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
// El puente es CommonJS (arranca sin package.json); las pruebas son ESM.
const require = createRequire(import.meta.url)
const { parseDesafio, cabeceraDigest } = require('./digest.js')

/* ─────────────────────────────────────────────────────────────────────────
   DIGEST — verificado contra el VECTOR OFICIAL del RFC 2617 §3.5.

   Mismo criterio que `server/lib/totp.js`: una implementación de protocolo se
   comprueba contra el ejemplo de la especificación, no contra lo que uno cree
   que debería salir. Si el vector pasa, el aparato coincide.

   No se prueba la red: `pedirConDigest` es plomería (dos `fetch`), y lo que
   puede estar mal es la aritmética y el desarmado del desafío.
───────────────────────────────────────────────────────────────────────── */

// RFC 2617 §3.5 — "An Example"
const RFC = {
  usuario: 'Mufasa',
  clave: 'Circle Of Life',
  metodo: 'GET',
  uri: '/dir/index.html',
  cnonce: '0a4f113b',
  nc: 1,
  desafio: {
    realm: 'testrealm@host.com',
    qop: 'auth,auth-int',
    nonce: 'dcd98b7102dd2f0e8b11d0f600bfb0c093',
    opaque: '5ccc069c403ebaf9f0171e9517f40e41',
  },
}

describe('vector oficial del RFC 2617', () => {
  it('calcula el response del ejemplo de la especificación', () => {
    expect(cabeceraDigest(RFC))
      .toMatch(/response="6629fae49393a05397450978507c4ef1"/)
  })

  it('manda nc y cnonce cuando el servidor ofrece qop=auth', () => {
    const h = cabeceraDigest(RFC)
    expect(h).toMatch(/qop=auth/)
    expect(h).toMatch(/nc=00000001/)
    expect(h).toMatch(/cnonce="0a4f113b"/)
  })

  it('devuelve el opaque tal cual lo mandó el servidor', () => {
    expect(cabeceraDigest(RFC)).toMatch(/opaque="5ccc069c403ebaf9f0171e9517f40e41"/)
  })
})

describe('desarmar el desafío', () => {
  it('lee el WWW-Authenticate con valores entre comillas', () => {
    const d = parseDesafio(
      'Digest realm="testrealm@host.com", qop="auth", nonce="abc123", opaque="xyz"')
    expect(d).toMatchObject({ realm: 'testrealm@host.com', qop: 'auth', nonce: 'abc123', opaque: 'xyz' })
  })

  /* ⚠️ No todos los firmware entrecomillan. Un desafío mal leído no se nota
     como error de formato: se manda una firma incorrecta y el aparato responde
     otro 401, que se leería como "credenciales malas". */
  it('lee también los valores SIN comillas', () => {
    const d = parseDesafio('Digest realm=hik, nonce=abc123, qop=auth, algorithm=MD5')
    expect(d).toMatchObject({ realm: 'hik', nonce: 'abc123', algorithm: 'MD5' })
  })

  it('un realm con comas no parte el campo', () => {
    expect(parseDesafio('Digest realm="a, b, c", nonce="n1"').realm).toBe('a, b, c')
  })

  it.each([[null], [undefined], ['']])('una cabecera vacía (%s) da null', (h) => {
    expect(parseDesafio(h)).toBe(null)
  })

  // Basic no se firma como Digest: devolver null hace que se propague el 401
  it('no confunde Basic con Digest', () => {
    expect(parseDesafio('Basic realm="hik"')).toBe(null)
  })

  // Sin nonce no hay nada que firmar
  it('un Digest sin nonce no sirve', () => {
    expect(parseDesafio('Digest realm="hik"')).toBe(null)
  })
})

/* Algunos aparatos viejos no ofrecen `qop` y hablan el Digest original
   (RFC 2069), cuyo `response` se calcula sin nc ni cnonce. Mandarlos igual
   produce un 401 que parecería contraseña equivocada. */
describe('sin qop cae al Digest original (RFC 2069)', () => {
  const sinQop = { ...RFC, desafio: { realm: 'hik', nonce: 'n1' } }

  it('no manda nc ni cnonce', () => {
    const h = cabeceraDigest(sinQop)
    expect(h).not.toMatch(/qop=/)
    expect(h).not.toMatch(/nc=/)
    expect(h).not.toMatch(/cnonce=/)
  })

  it('el response es MD5(HA1:nonce:HA2)', () => {
    const crypto = require('node:crypto')
    const md5 = s => crypto.createHash('md5').update(s).digest('hex')
    const ha1 = md5('Mufasa:hik:Circle Of Life')
    const ha2 = md5('GET:/dir/index.html')
    expect(cabeceraDigest(sinQop))
      .toMatch(new RegExp(`response="${md5(`${ha1}:n1:${ha2}`)}"`))
  })
})

describe('cosas que el aparato manda y hay que tolerar', () => {
  // Hikvision ofrece qop="auth,auth-int"; solo se implementa auth
  it('elige auth cuando ofrecen auth,auth-int', () => {
    expect(cabeceraDigest(RFC)).toMatch(/qop=auth(,|\s|$)/)
  })

  it('incluye el algorithm solo si el servidor lo mandó', () => {
    expect(cabeceraDigest(RFC)).not.toMatch(/algorithm=/)
    expect(cabeceraDigest({ ...RFC, desafio: { ...RFC.desafio, algorithm: 'MD5' } }))
      .toMatch(/algorithm=MD5/)
  })

  /* Sin cnonce fijo se genera uno aleatorio — es lo que pasa en producción.
     Dos peticiones seguidas no deben reusarlo. */
  it('genera un cnonce distinto en cada llamada', () => {
    const sin = { ...RFC, cnonce: undefined }
    expect(cabeceraDigest(sin)).not.toBe(cabeceraDigest(sin))
  })
})
