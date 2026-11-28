import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createRequire } from 'node:module'
import http from 'node:http'

/* ─────────────────────────────────────────────────────────────────────────
   EL WEBSOCKET DE AVISOS EN VIVO.

   Antes cualquiera abría un socket sin token y recibía CADA cobro (nombre y número
   del empleado, servicio, precio) y CADA comanda (nombre y nacimiento del paciente,
   dieta, comentarios) de TODAS las empresas. Estas pruebas levantan un servidor en
   loopback (127.0.0.1, puerto efímero) y abren sockets de verdad: la regla vive en
   cómo se conectan el servidor y los sockets, no en una función aislada.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'
const jwt = require('jsonwebtoken')
const WebSocket = require('ws')
const ws = require('./ws.js')
const { SECRET } = require('./middleware/auth.js')

const sesion = (role, client_id) => jwt.sign({ id: 7, username: 'x', role, client_id }, SECRET, { expiresIn: '10m' })

let server, url
beforeAll(async () => {
  server = http.createServer()
  ws.init(server)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  url = `ws://127.0.0.1:${server.address().port}`
})
afterAll(async () => { server.closeAllConnections?.(); await new Promise((r) => server.close(r)) })

// Abre un socket; opcionalmente se autentica y espera el auth_ok. Junta todo lo recibido.
async function abrir(token) {
  const c = new WebSocket(url)
  const recibidos = []
  const cierre = { code: null }
  c.on('message', (m) => recibidos.push(JSON.parse(String(m))))
  c.on('close', (code) => { cierre.code = code })
  c.on('error', () => {})
  await new Promise((r) => c.on('open', r))
  if (token) {
    c.send(JSON.stringify({ type: 'auth', token }))
    await espera(() => recibidos.some((m) => m.type === 'auth_ok') || cierre.code != null)
  }
  return { c, recibidos, cierre }
}

const espera = async (cond, ms = 1500) => {
  const fin = Date.now() + ms
  while (Date.now() < fin) { if (cond()) return true; await new Promise((r) => setTimeout(r, 10)) }
  return false
}
const pausa = (ms = 150) => new Promise((r) => setTimeout(r, ms))
const avisos = (s) => s.recibidos.filter((m) => m.type !== 'auth_ok')

describe('puedeRecibir', () => {
  it('super_admin (null) recibe todo; una empresa solo lo suyo', () => {
    expect(ws.puedeRecibir(null, 3)).toBe(true)
    expect(ws.puedeRecibir(null, null)).toBe(true)
    expect(ws.puedeRecibir(3, 3)).toBe(true)
    expect(ws.puedeRecibir(3, '3')).toBe(true)
    expect(ws.puedeRecibir(3, 4)).toBe(false)
  })
  it('un aviso sin empresa NO llega a las cuentas de empresa (falla cerrado)', () => {
    expect(ws.puedeRecibir(3, null)).toBe(false)
    expect(ws.puedeRecibir(3, undefined)).toBe(false)
  })
})

describe('leerAuth', () => {
  it('acepta un token de sesión y rechaza lo demás', () => {
    expect(ws.leerAuth(JSON.stringify({ type: 'auth', token: sesion('admin_empresa', 3) })).empresa).toBe(3)
    expect(ws.leerAuth(JSON.stringify({ type: 'auth', token: sesion('super_admin', null) })).empresa).toBeNull()
    expect(ws.leerAuth('no es json')).toBeNull()
    expect(ws.leerAuth(JSON.stringify({ type: 'otra', token: sesion('admin_empresa', 3) }))).toBeNull()
    // el state del SSO se firma con la misma llave: no es una sesión
    const state = jwt.sign({ nonce: 'n', uso: 'sso' }, SECRET, { expiresIn: '10m' })
    expect(ws.leerAuth(JSON.stringify({ type: 'auth', token: state }))).toBeNull()
    // una cuenta de empresa sin empresa no tiene a qué acotarse
    expect(ws.leerAuth(JSON.stringify({ type: 'auth', token: sesion('admin_empresa', undefined) }))).toBeNull()
    expect(ws.leerAuth(JSON.stringify({ type: 'auth', token: jwt.sign({ id: 7, role: 'super_admin' }, 'otra', { expiresIn: '10m' }) }))).toBeNull()
  })
})

describe('socket de verdad', () => {
  it('un socket SIN autenticar no recibe nada', async () => {
    const anonimo = await abrir(null)
    ws.broadcast({ type: 'purchase', data: { client_id: 3, employee_name: 'Ana' } })
    await pausa()
    expect(avisos(anonimo)).toEqual([])
    anonimo.c.close()
  })

  it('cada empresa recibe SOLO sus avisos; super_admin recibe todos', async () => {
    const a = await abrir(sesion('admin_empresa', 3))
    const b = await abrir(sesion('admin_empresa', 4))
    const root = await abrir(sesion('super_admin', null))
    ws.broadcast({ type: 'purchase', data: { client_id: 3, employee_name: 'Ana' } })
    ws.broadcast({ type: 'comanda', data: { client_id: 4, patient_name: 'Luis' } })
    await pausa()
    expect(avisos(a).map((m) => m.data.client_id)).toEqual([3])
    expect(avisos(b).map((m) => m.data.client_id)).toEqual([4])
    expect(avisos(root).map((m) => m.data.client_id)).toEqual([3, 4])
    ;[a, b, root].forEach((s) => s.c.close())
  })

  it('un aviso sin cuerpo lleva la empresa explícita', async () => {
    const a = await abrir(sesion('admin_empresa', 3))
    const b = await abrir(sesion('admin_empresa', 4))
    ws.broadcast({ type: 'comanda' }, 3)
    ws.broadcast({ type: 'comanda' })            // sin empresa: no llega a ninguna cuenta de empresa
    await pausa()
    expect(avisos(a)).toHaveLength(1)
    expect(avisos(b)).toHaveLength(0)
    ;[a, b].forEach((s) => s.c.close())
  })

  it('una autenticación inválida cierra el socket (4401)', async () => {
    const malo = await abrir('token-falso')
    await espera(() => malo.cierre.code != null)
    expect(malo.cierre.code).toBe(4401)
  })

  it('lo que se mande DESPUÉS de autenticarse se ignora (no cambia de empresa)', async () => {
    const a = await abrir(sesion('admin_empresa', 3))
    a.c.send(JSON.stringify({ type: 'auth', token: sesion('super_admin', null) }))
    await pausa(80)
    ws.broadcast({ type: 'purchase', data: { client_id: 9 } })
    await pausa()
    expect(avisos(a)).toEqual([])
    a.c.close()
  })
})
