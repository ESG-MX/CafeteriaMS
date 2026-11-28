import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'node:module'
import http from 'node:http'

/* ─────────────────────────────────────────────────────────────────────────
   EL LIMITADOR DE INTENTOS DE LOGIN.

   Se había puesto `keyGenerator: ipKeyGenerator` a secas. La librería lo invoca con
   la PETICIÓN y ese ayudante devuelve su primer argumento si no es una IPv6 en
   texto: la llave era el objeto de la petición, distinta en cada intento, y el tope
   de 10 por IP nunca se aplicaba. Se prueba el limitador de verdad: un servidor en
   loopback y peticiones reales.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const express = require('express')
const { crearLoginLimiter, claveDeIp } = require('./limitadorLogin.js')

let server, base
beforeAll(async () => {
  const app = express()
  app.set('trust proxy', 1)
  // max 3 para no hacer 11 peticiones; todo lo demás es la configuración real
  app.use('/login', crearLoginLimiter({ max: 3 }))
  app.post('/login', (req, res) => res.status(req.query.ok ? 200 : 401).json({}))
  server = http.createServer(app)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }))

const intentar = (ip, ok = false) =>
  fetch(`${base}/login${ok ? '?ok=1' : ''}`, { method: 'POST', headers: { 'X-Forwarded-For': ip } }).then((r) => r.status)

describe('claveDeIp', () => {
  it('la llave es la IP (texto), no la petición', () => {
    expect(claveDeIp({ ip: '187.190.164.48' })).toBe('187.190.164.48')
    expect(typeof claveDeIp({ ip: '187.190.164.48' })).toBe('string')
  })
})

describe('el tope se aplica de verdad', () => {
  it('tras N intentos fallidos desde la MISMA IP responde 429', async () => {
    const ip = '10.1.1.1'
    expect(await intentar(ip)).toBe(401)
    expect(await intentar(ip)).toBe(401)
    expect(await intentar(ip)).toBe(401)
    expect(await intentar(ip)).toBe(429)
  })

  it('otra IP no hereda el bloqueo', async () => {
    expect(await intentar('10.2.2.2')).toBe(401)
  })

  it('los intentos EXITOSOS no cuentan', async () => {
    const ip = '10.3.3.3'
    for (let i = 0; i < 6; i++) expect(await intentar(ip, true)).toBe(200)
    expect(await intentar(ip)).toBe(401)
  })
})

describe('index.js usa el limitador compartido', () => {
  it('no vuelve a poner ipKeyGenerator a secas', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8')
    expect(src).toContain('crearLoginLimiter()')
    expect(src).not.toMatch(/keyGenerator:\s*ipKeyGenerator/)
  })
})

describe('limitador general (renew, mfa, sso/exchange)', () => {
  const { crearLimitador } = require('./limitadorLogin.js')
  let srv, url
  beforeAll(async () => {
    const app = express()
    app.set('trust proxy', 1)
    app.use('/renew', crearLimitador({ max: 3 }))
    app.post('/renew', (req, res) => res.json({ ok: true }))          // SIEMPRE 200: aquí cuentan todas
    srv = http.createServer(app)
    await new Promise((r) => srv.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${srv.address().port}`
  })
  afterAll(() => new Promise((r) => { srv.closeAllConnections?.(); srv.close(r) }))

  const golpear = (ip) => fetch(`${url}/renew`, { method: 'POST', headers: { 'X-Forwarded-For': ip } }).then((r) => r.status)

  it('cuenta TODAS las peticiones, también las exitosas (a diferencia del de login)', async () => {
    const ip = '10.9.9.1'
    expect(await golpear(ip)).toBe(200)
    expect(await golpear(ip)).toBe(200)
    expect(await golpear(ip)).toBe(200)
    expect(await golpear(ip)).toBe(429)
  })

  it('otra IP no hereda el bloqueo', async () => {
    expect(await golpear('10.9.9.2')).toBe(200)
  })
})

describe('index.js monta los limitadores de las rutas de auth', () => {
  it('renew, mfa y sso/exchange tienen el suyo, ANTES del router de auth', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8')
    const router = src.indexOf("app.use('/api/auth',       require('./routes/auth')")
    for (const ruta of ['/api/auth/renew', '/api/auth/mfa', '/api/auth/sso/exchange']) {
      const i = src.indexOf(`app.use('${ruta}'`)
      expect(i, ruta).toBeGreaterThan(-1)
      expect(i, ruta).toBeLessThan(router)
    }
  })
})
