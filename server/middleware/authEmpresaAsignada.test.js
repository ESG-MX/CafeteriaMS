import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   LA EMPRESA ELEGIDA POR UNA CUENTA DE EMPRESAS ASIGNADAS (super_consulta).

   Elige la empresa en la pantalla y la manda como `client_id`. El middleware
   `auth` la valida contra user_clients y, solo para esa petición, la pone como
   `req.user.client_id`: casi todas las rutas ya se acotan por ese campo.

   🚨 Lo que cuesta caro:
   · que una empresa NO asignada se acepte — mostraría datos ajenos;
   · que un valor mal formado "caiga" en la empresa del token — mostraría los
     datos de una empresa con el nombre de otra;
   · que la regla se derrame a otros roles (admin_empresa NO elige empresa).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'
const jwt   = require('jsonwebtoken')
const repo  = require('../repositories/users.repo')
const { auth, scopeClient, SECRET } = require('./auth.js')
const purchases = require('../services/purchases.service.js')

const ROL = 'super_consulta'
const TOKEN_CLIENT = 10   // la empresa con la que arrancó la sesión
const OTRA = 11

const pase = (role, extra = {}) => jwt.sign(
  { id: 7, username: 'ana', role, client_id: TOKEN_CLIENT, client_name: 'Demo Company D',
    client_type: 'comedor', ...extra }, SECRET)

// Resuelve cuando la petición sigue (next) o se responde (res.json)
const correr = (role, { query, baseUrl = '/api/employees', method = 'GET' } = {}) =>
  new Promise((resolve) => {
    const req = { method, baseUrl, query, headers: { authorization: `Bearer ${pase(role)}` } }
    const res = {
      code: null, body: null,
      status(c) { this.code = c; return this },
      json(b) { this.body = b; resolve({ req, res, siguio: false }); return this },
    }
    auth(req, res, () => resolve({ req, res, siguio: true }))
  })

beforeEach(() => {
  vi.spyOn(repo, 'estaAsignada').mockResolvedValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('una empresa asignada', () => {
  it('se acepta y pasa a ser el client_id de ESA petición', async () => {
    const r = await correr(ROL, { query: { client_id: String(OTRA) } })
    expect(r.siguio).toBe(true)
    expect(repo.estaAsignada).toHaveBeenCalledWith(7, OTRA)
    expect(r.req.user.client_id).toBe(OTRA)
  })

  it('lo demás de la sesión no cambia (solo se reemplaza client_id)', async () => {
    const r = await correr(ROL, { query: { client_id: String(OTRA) } })
    expect(r.req.user).toMatchObject({ id: 7, username: 'ana', role: ROL, client_type: 'comedor', client_name: 'Demo Company D' })
  })

  it('las rutas existentes quedan acotadas SIN tocarlas: scopeClient y purchases.scopeOf', async () => {
    const r = await correr(ROL, { query: { client_id: String(OTRA) } })
    expect(scopeClient(r.req)).toBe(OTRA)
    expect(purchases.scopeOf(r.req.user, r.req.query.client_id)).toBe(OTRA)
  })

  it('la misma empresa del token no consulta la base', async () => {
    const r = await correr(ROL, { query: { client_id: String(TOKEN_CLIENT) } })
    expect(r.siguio).toBe(true)
    expect(repo.estaAsignada).not.toHaveBeenCalled()
    expect(r.req.user.client_id).toBe(TOKEN_CLIENT)
  })

  it('sin client_id usa la del token y no consulta la base', async () => {
    for (const query of [undefined, {}, { client_id: '' }]) {
      const r = await correr(ROL, { query })
      expect(r.siguio).toBe(true)
      expect(r.req.user.client_id).toBe(TOKEN_CLIENT)
    }
    expect(repo.estaAsignada).not.toHaveBeenCalled()
  })
})

describe('🚨 cierra por defecto', () => {
  it('una empresa NO asignada es 403 y la petición no sigue', async () => {
    repo.estaAsignada.mockResolvedValue(false)
    const r = await correr(ROL, { query: { client_id: '99' } })
    expect(r.siguio).toBe(false)
    expect(r.res.code).toBe(403)
  })

  it.each(['0', '-3', 'abc', '1 OR 1=1', '1.5', '11;DROP', '12345678901'])(
    'un valor mal formado (%s) es 400: no se adivina ni cae a la del token', async (valor) => {
      const r = await correr(ROL, { query: { client_id: valor } })
      expect(r.siguio).toBe(false)
      expect(r.res.code).toBe(400)
      expect(repo.estaAsignada).not.toHaveBeenCalled()
    })

  it('client_id repetido en el query (arreglo) es 400', async () => {
    const r = await correr(ROL, { query: { client_id: ['11', '12'] } })
    expect(r.siguio).toBe(false)
    expect(r.res.code).toBe(400)
  })

  it('si la base falla al validar, NO sigue (500) y no se concede nada', async () => {
    repo.estaAsignada.mockRejectedValue(new Error('base caída'))
    const r = await correr(ROL, { query: { client_id: String(OTRA) } })
    expect(r.siguio).toBe(false)
    expect(r.res.code).toBe(500)
  })

  it('solo lectura se revisa ANTES: un POST con client_id es 403 y ni toca la base', async () => {
    const r = await correr(ROL, { method: 'POST', query: { client_id: String(OTRA) } })
    expect(r.siguio).toBe(false)
    expect(r.res.code).toBe(403)
    expect(r.res.body.solo_lectura).toBe(true)
    expect(repo.estaAsignada).not.toHaveBeenCalled()
  })
})

describe('alcance de la regla', () => {
  it('/api/auth queda fuera (es de su propia cuenta)', async () => {
    const r = await correr(ROL, { method: 'POST', baseUrl: '/api/auth', query: { client_id: '99' } })
    expect(r.siguio).toBe(true)
    expect(repo.estaAsignada).not.toHaveBeenCalled()
    expect(r.req.user.client_id).toBe(TOKEN_CLIENT)
  })

  it.each(['admin_empresa', 'adc', 'comandas', 'scanner', 'cocina'])(
    '🚨 %s NO elige empresa: su client_id sigue siendo el del token', async (role) => {
      const r = await correr(role, { query: { client_id: '99' } })
      expect(r.siguio).toBe(true)
      expect(repo.estaAsignada).not.toHaveBeenCalled()
      expect(r.req.user.client_id).toBe(TOKEN_CLIENT)
      expect(scopeClient(r.req)).toBe(TOKEN_CLIENT)      // scopeClient lo sigue forzando
    })

  it('super_admin conserva lo suyo: pide la que quiera por scopeClient, sin validar asignación', async () => {
    const r = await correr('super_admin', { query: { client_id: '99' } })
    expect(r.siguio).toBe(true)
    expect(repo.estaAsignada).not.toHaveBeenCalled()
    expect(r.req.user.client_id).toBe(TOKEN_CLIENT)
    expect(scopeClient(r.req)).toBe('99')
  })
})

describe('el repositorio ofrece lo que las pantallas necesitan', () => {
  it('empresasAsignadas trae week_mode (Reportes parte las semanas con él)', async () => {
    const db = require('../db')
    repo.estaAsignada.mockRestore()
    const spy = vi.spyOn(db, 'allAsync').mockResolvedValue([])
    await repo.empresasAsignadas(7)
    expect(spy.mock.calls[0][0]).toMatch(/c\.week_mode/)
  })
})
