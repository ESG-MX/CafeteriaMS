import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

/* middleware/auth hace process.exit(1) si falta JWT_SECRET, así que se define
   ANTES del primer require que lo arrastre. */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'

const jwt     = require('jsonwebtoken')
const repo    = require('../repositories/users.repo.js')
const lib     = require('../lib/sso.js')
const db      = require('../db.js')
const { SECRET } = require('../middleware/auth.js')
const service = require('./sso.service.js')

/* ─────────────────────────────────────────────────────────────────────────
   Reglas del SSO. Antes vivían dentro del route y no tenían red — incluida la
   más importante: que existir en el tenant NO alcanza para entrar a CafeteriaMS.
───────────────────────────────────────────────────────────────────────── */

const REQ = { protocol: 'https', headers: {}, get: () => 'cms.test' }
const USUARIO = (extra = {}) => ({
  id: 7, username: 'GB_ESG', role: 'super_admin', active: 1,
  email: 'pedro@cafeteria.example', client_id: null, ...extra,
})

beforeEach(() => {
  process.env.AZURE_TENANT_ID = 't'
  process.env.AZURE_CLIENT_ID = 'c'
  process.env.AZURE_CLIENT_SECRET = 's'
  vi.restoreAllMocks()
  vi.spyOn(lib, 'canjearCodigo').mockResolvedValue('id-token')
  vi.spyOn(lib, 'leerIdToken').mockReturnValue({ correo: 'pedro@cafeteria.example' })
  vi.spyOn(repo, 'findActivoByEmail').mockResolvedValue(USUARIO())
  vi.spyOn(repo, 'getById').mockResolvedValue(USUARIO())
  vi.spyOn(repo, 'marcarLogin').mockResolvedValue({})
  vi.spyOn(db, 'getAsync').mockResolvedValue({ id: 3, name: 'Demo Company C', type: 'hospital' })
})
afterEach(() => {
  delete process.env.AZURE_TENANT_ID
  delete process.env.AZURE_CLIENT_ID
  delete process.env.AZURE_CLIENT_SECRET
})

const stateValido = () => jwt.sign({ nonce: 'n', uso: 'sso' }, SECRET, { expiresIn: '10m' })
const callback = (extra = {}) => service.resolverCallback(REQ, { code: 'abc', state: stateValido(), ...extra })

describe('inicio', () => {
  it('devuelve la URL de Microsoft', () => {
    expect(service.iniciar(REQ)).toContain('/authorize?')
  })

  it('sin configurar no arma nada', () => {
    delete process.env.AZURE_CLIENT_ID
    expect(() => service.iniciar(REQ)).toThrow(/no está configurado/i)
  })
})

describe('vuelta de Microsoft', () => {
  it('con identidad conocida devuelve un ticket', async () => {
    const t = jwt.verify(await callback(), SECRET)
    expect(t).toMatchObject({ uid: 7, uso: 'sso_ticket' })
  })

  /* 🚨 La regla que sostiene todo: existir en el tenant no alcanza. Sin esto,
     cualquier empleado del operador entraría a CafeteriaMS. */
  it('un correo del tenant SIN cuenta de CafeteriaMS no entra', async () => {
    repo.findActivoByEmail.mockResolvedValue(null)
    await expect(callback()).rejects.toThrow(/No hay una cuenta de CafeteriaMS/i)
  })

  // El tipo de cuenta decide el ruteo, no el hecho de tener correo.
  it('una cuenta de CLIENTE no entra por Microsoft aunque tenga correo', async () => {
    repo.findActivoByEmail.mockResolvedValue(USUARIO({ role: 'admin_empresa' }))
    await expect(callback()).rejects.toThrow(/no inicia sesión con Microsoft/i)
  })

  it('un kiosco tampoco', async () => {
    repo.findActivoByEmail.mockResolvedValue(USUARIO({ role: 'scanner' }))
    await expect(callback()).rejects.toThrow(/no inicia sesión con Microsoft/i)
  })

  /* El `state` ata la respuesta a una solicitud nuestra: sin verificarlo, otro
     sitio podría disparar el callback. */
  it('rechaza un state ajeno o alterado', async () => {
    await expect(callback({ state: 'inventado' })).rejects.toThrow(/expiró o fue alterada/i)
  })

  it('rechaza un state caducado', async () => {
    const viejo = jwt.sign({ nonce: 'n', uso: 'sso' }, SECRET, { expiresIn: -10 })
    await expect(callback({ state: viejo })).rejects.toThrow(/expiró o fue alterada/i)
  })

  it('el nonce del state se pasa a la validación del token', async () => {
    await callback()
    expect(lib.leerIdToken).toHaveBeenCalledWith('id-token', { nonce: 'n' })
  })

  /* 🔒 El state debe ser el que EMITIÓ iniciar(): con `uso:'sso'` y con nonce. Antes
     cualquier JWT firmado con la misma llave (una sesión, un ticket) pasaba como
     state y, sin nonce, la comprobación del id_token se saltaba. */
  it('rechaza como state un token de otro propósito (sesión, ticket)', async () => {
    const sesion = jwt.sign({ id: 7, username: 'x', role: 'super_admin' }, SECRET, { expiresIn: '10m' })
    const ticket = jwt.sign({ uid: 7, uso: 'sso_ticket' }, SECRET, { expiresIn: '60s' })
    await expect(callback({ state: sesion })).rejects.toThrow(/expiró o fue alterada/i)
    await expect(callback({ state: ticket })).rejects.toThrow(/expiró o fue alterada/i)
    expect(lib.canjearCodigo).not.toHaveBeenCalled()
  })

  it('rechaza un state con uso correcto pero SIN nonce', async () => {
    const sinNonce = jwt.sign({ uso: 'sso' }, SECRET, { expiresIn: '10m' })
    await expect(callback({ state: sinNonce })).rejects.toThrow(/expiró o fue alterada/i)
  })
})

describe('canje del ticket', () => {
  const ticket = (claims = {}, opts = {}) =>
    jwt.sign({ uid: 7, uso: 'sso_ticket', ...claims }, SECRET, { expiresIn: '60s', ...opts })

  it('super_admin primero elige empresa', async () => {
    expect(await service.canjearTicket({ ticket: ticket() })).toEqual({ need_company: true })
  })

  it('con empresa devuelve la sesión', async () => {
    const { payload } = await service.canjearTicket({ ticket: ticket(), client_id: 3 }, '10.0.0.1')
    expect(payload).toMatchObject({ id: 7, role: 'super_admin', client_id: 3 })
  })

  it('un rol sin empresa propia entra directo', async () => {
    repo.getById.mockResolvedValue(USUARIO({ role: 'adc', client_id: 5 }))
    const { payload } = await service.canjearTicket({ ticket: ticket() })
    expect(payload.role).toBe('adc')
  })

  it('registra el acceso', async () => {
    await service.canjearTicket({ ticket: ticket(), client_id: 3 }, '10.0.0.1')
    expect(repo.marcarLogin).toHaveBeenCalledWith(7, '10.0.0.1')
  })

  /* 🚨 El `uso` impide presentar aquí un token de SESIÓN, que también va
     firmado con el mismo secreto y duraría 30 min en vez de 60 s. */
  it('no acepta un token que no sea ticket', async () => {
    const sesion = jwt.sign({ id: 7, username: 'GB_ESG' }, SECRET, { expiresIn: '30m' })
    await expect(service.canjearTicket({ ticket: sesion })).rejects.toThrow(/expiró/i)
  })

  it('no acepta un ticket caducado', async () => {
    await expect(service.canjearTicket({ ticket: ticket({}, { expiresIn: -5 }) })).rejects.toThrow(/expiró/i)
  })

  it('no acepta un ticket firmado con otra llave', async () => {
    const ajeno = jwt.sign({ uid: 7, uso: 'sso_ticket' }, 'otra-llave', { expiresIn: '60s' })
    await expect(service.canjearTicket({ ticket: ajeno })).rejects.toThrow(/expiró/i)
  })

  // La cuenta pudo desactivarse entre el redirect y el canje.
  it('una cuenta desactivada no completa el canje', async () => {
    repo.getById.mockResolvedValue(USUARIO({ active: 0 }))
    await expect(service.canjearTicket({ ticket: ticket() })).rejects.toThrow(/ya no está activa/i)
  })
})
