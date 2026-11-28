import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   LA PUERTA DE RENOVACIÓN.

   Un pase vencido sirve para PEDIR uno nuevo, no para cobrar. Este middleware
   es lo único que lo deja llegar a la ventanilla; el `auth` normal lo sigue
   rechazando en todas partes.

   Existe por las unidades sin señal (Demo Company B): la terminal cobra el día entero
   contra su copia local y, al volver el enlace, su pase lleva horas vencido.
   Antes el servidor cerraba la puerta JUSTO cuando había cobros que subir, y
   la cola esperaba a que alguien tecleara la contraseña — cosa que en plena
   hora de servicio nadie nota.

   🚨 Lo que se vigila aquí es que la gracia no se derrame: ni a cuentas de
   persona, ni más allá de la ventana, ni a un token con firma falsa.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'
const jwt = require('jsonwebtoken')
const { authRenovacion, auth, SECRET } = require('./auth.js')
const { diasSinEnlace } = require('../../shared/offline.json')

const AHORA = Date.parse('2026-08-31T18:00:00Z')
const minutos = (m) => m * 60_000
const dias    = (d) => d * 86_400_000

// Un pase firmado que caducó hace `vencidoHace` ms (negativo = todavía vigente)
const pase = (rol, vencidoHace, secreto = SECRET) => jwt.sign(
  { id: 7, username: 'scanner_demo_b', role: rol, client_id: 3,
    exp: Math.floor((AHORA - vencidoHace) / 1000) },
  secreto)

const correr = (token) => {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} }
  const res = { code: null, body: null,
    status(c) { this.code = c; return this },
    json(b) { this.body = b; return this } }
  let siguio = false
  authRenovacion(req, res, () => { siguio = true })
  return { req, res, siguio }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(AHORA) })
afterEach(() => vi.useRealTimers())

// La terminal de cocina es un kiosco igual que la de cobro: la gracia sale de
// `tipo` en permissions.json, no de una lista de nombres.
describe('la terminal de cocina (hospital) también tiene gracia', () => {
  it('un pase vencido hace 7 h sigue pudiendo renovar', () => {
    expect(correr(pase('cocina', minutos(420))).siguio).toBe(true)
  })

  it('pero no se derrama a una cuenta de persona', () => {
    expect(correr(pase('comandas', minutos(420))).siguio).toBe(false)
  })
})

describe('pase vigente: como siempre', () => {
  it('pasa, y sin marca de vencido', () => {
    const { siguio, req } = correr(pase('scanner', -minutos(10)))
    expect(siguio).toBe(true)
    expect(req.renovacionVencida).toBeUndefined()
  })

  // La gracia es solo para lo vencido: una cuenta de persona vigente pasa igual
  it('una cuenta de persona vigente también pasa', () => {
    expect(correr(pase('adc', -minutos(10))).siguio).toBe(true)
  })
})

describe('pase vencido de una TERMINAL', () => {
  it('pasa dentro de la ventana y se marca cuánto llevaba vencido', () => {
    const { siguio, req } = correr(pase('scanner', minutos(420)))   // 7 h
    expect(siguio).toBe(true)
    expect(req.renovacionVencida).toBe(420)
  })

  it('el borde de la ventana entra', () => {
    expect(correr(pase('scanner', dias(diasSinEnlace) - minutos(1))).siguio).toBe(true)
  })

  /* Pasada la ventana vuelve a pedir contraseña, y es lo correcto: una máquina
     incomunicada una semana debe re-autenticarse con una persona enfrente. */
  it('pasada la ventana se cierra la puerta', () => {
    const { siguio, res } = correr(pase('scanner', dias(diasSinEnlace) + minutos(1)))
    expect(siguio).toBe(false)
    expect(res.code).toBe(401)
  })
})

/* 🚨 La gracia es SOLO para kioscos. En una cuenta de persona hay alguien
   enfrente que ve la pantalla de Login y vuelve a entrar; y su token alcanza
   reportes y datos de todas las unidades, no una pantalla de cobro. */
describe('la gracia no se derrama', () => {
  it.each([['adc'], ['super_admin'], ['admin_empresa'], ['comandas']])(
    'una cuenta %s vencida NO entra', (rol) => {
      const { siguio, res } = correr(pase(rol, minutos(60)))
      expect(siguio).toBe(false)
      expect(res.code).toBe(401)
    })

  // `ignoreExpiration` no ignora la FIRMA: un token inventado sigue muriendo
  it('un pase con firma falsa no entra, ni vigente ni vencido', () => {
    expect(correr(pase('scanner', minutos(60), 'otro-secreto')).siguio).toBe(false)
    expect(correr(pase('scanner', -minutos(10), 'otro-secreto')).siguio).toBe(false)
  })

  it.each([[undefined], ['no-es-un-token']])('basura (%s) no entra', (t) => {
    expect(correr(t).siguio).toBe(false)
  })
})

/* El middleware NORMAL no se tocó: el pase vencido solo sirve en la ventanilla.
   Si esto dejara de ser cierto, un token muerto podría cobrar. */
describe('el resto del sistema sigue rechazando el pase vencido', () => {
  it('`auth` no acepta un pase vencido de kiosco', () => {
    const req = { headers: { authorization: `Bearer ${pase('scanner', minutos(60))}` } }
    const res = { code: null, status(c) { this.code = c; return this }, json() { return this } }
    let siguio = false
    auth(req, res, () => { siguio = true })
    expect(siguio).toBe(false)
    expect(res.code).toBe(401)
  })
})
