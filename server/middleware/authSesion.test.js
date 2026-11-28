import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   UN TOKEN DE SESIÓN ES EL ÚNICO QUE SIRVE EN `auth`.

   El `state` del SSO ({nonce, uso:'sso'}) y el ticket ({uid, uso:'sso_ticket'})
   se firman con la MISMA llave que las sesiones, y el primero se le entrega a
   cualquiera que abra GET /api/auth/sso/start. Sin amarrar el token a su
   propósito, pasaba como sesión sin id, rol ni empresa; `menus.js` (solo `auth`)
   caía entonces en el client_id que mandara quien llamaba y leía y escribía los
   menús de cualquier empresa.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'
const jwt = require('jsonwebtoken')
const { auth, authRenovacion, exigirEmpresa, SECRET } = require('./auth.js')

const firmar = (payload, opts = { expiresIn: '10m' }) => jwt.sign(payload, SECRET, opts)

const correr = (fn, token, extra = {}) => {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, method: 'GET', baseUrl: '/api/menus', query: {}, ...extra }
  const res = { code: null, body: null,
    status(c) { this.code = c; return this },
    json(b) { this.body = b; return this } }
  let siguio = false
  fn(req, res, () => { siguio = true })
  return { req, res, siguio }
}

describe('auth() solo acepta tokens de sesión', () => {
  it('una sesión normal pasa', () => {
    const { siguio, req } = correr(auth, firmar({ id: 7, username: 'x', role: 'admin_empresa', client_id: 3 }))
    expect(siguio).toBe(true)
    expect(req.user.client_id).toBe(3)
  })

  it('el `state` del SSO NO pasa como sesión', () => {
    const { siguio, res } = correr(auth, firmar({ nonce: 'n', uso: 'sso' }))
    expect(siguio).toBe(false)
    expect(res.code).toBe(401)
  })

  it('el ticket del SSO NO pasa como sesión', () => {
    expect(correr(auth, firmar({ uid: 7, uso: 'sso_ticket' }, { expiresIn: '60s' })).siguio).toBe(false)
  })

  it('un token firmado pero sin id o sin rol NO pasa', () => {
    expect(correr(auth, firmar({ username: 'x', role: 'admin_empresa' })).siguio).toBe(false)
    expect(correr(auth, firmar({ id: 7, username: 'x' })).siguio).toBe(false)
    expect(correr(auth, firmar({ id: 'siete', role: 'admin_empresa' })).siguio).toBe(false)
    expect(correr(auth, firmar({ id: 7, role: '' })).siguio).toBe(false)
  })

  it('una sesión con `uso` tampoco pasa, aunque traiga id y rol', () => {
    expect(correr(auth, firmar({ id: 7, role: 'super_admin', uso: 'sso' })).siguio).toBe(false)
  })

  it('solo se acepta HS256 (el algoritmo no depende del default de la librería)', () => {
    const hs512 = jwt.sign({ id: 7, role: 'admin_empresa', client_id: 3 }, SECRET, { algorithm: 'HS512', expiresIn: '10m' })
    expect(correr(auth, hs512).siguio).toBe(false)
  })

  it('una firma ajena sigue rechazándose', () => {
    const ajeno = jwt.sign({ id: 7, role: 'super_admin' }, 'otra-llave', { expiresIn: '10m' })
    expect(correr(auth, ajeno).siguio).toBe(false)
  })
})

describe('la puerta de renovación tampoco acepta tokens de otro propósito', () => {
  it('el `state` del SSO no sirve para renovar', () => {
    expect(correr(authRenovacion, firmar({ nonce: 'n', uso: 'sso' })).siguio).toBe(false)
  })

  it('una sesión normal sigue renovando', () => {
    expect(correr(authRenovacion, firmar({ id: 7, role: 'scanner', client_id: 3 })).siguio).toBe(true)
  })
})

describe('exigirEmpresa: sin empresa no hay a qué acotarse', () => {
  const con = (user) => {
    const res = { code: null, status(c) { this.code = c; return this }, json() { return this } }
    let siguio = false
    exigirEmpresa({ user }, res, () => { siguio = true })
    return { siguio, code: res.code }
  }

  it('un usuario de empresa pasa', () => {
    expect(con({ id: 1, role: 'admin_empresa', client_id: 3 }).siguio).toBe(true)
  })

  it('un usuario que no es super_admin y no trae empresa NO pasa', () => {
    const r = con({ id: 1, role: 'admin_empresa' })
    expect(r.siguio).toBe(false)
    expect(r.code).toBe(403)
    expect(con({ role: undefined }).siguio).toBe(false)
  })

  it('super_admin pasa sin empresa (elige con client_id)', () => {
    expect(con({ id: 1, role: 'super_admin' }).siguio).toBe(true)
  })

  // La ruta de menús no tiene guard de feature: lo único que la acota es la empresa.
  it('menus.js usa exigirEmpresa', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/menus.js'), 'utf8')
    expect(src).toMatch(/router\.use\(auth,\s*exigirEmpresa\)/)
  })
})
