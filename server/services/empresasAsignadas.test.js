import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   ROL `super_consulta`: varias empresas asignadas, una a la vez, solo lectura.

   Lo que se vigila (cada punto es una fuga o una escritura si se rompe):
     · el cambio de empresa se valida contra user_clients, NUNCA contra el body;
     · /renew saca de una empresa que ya no le pertenece;
     · el rol es de solo lectura en el middleware que TODAS las rutas usan;
     · sin empresas asignadas no entra;
     · el rol nuevo sigue siendo de empresa única en el token: scopeClient lo
       trata como a un admin_empresa, no como a super_admin.

   ⚠️ CJS: createRequire + spy sobre el repo, para no tocar Azure SQL.
───────────────────────────────────────────────────────────────────────── */
const require = createRequire(import.meta.url)
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-de-prueba'
const jwt     = require('jsonwebtoken')
const repo    = require('../repositories/users.repo')
const service = require('./auth.service.js')
const { auth, scopeClient, adminOnly, SECRET } = require('../middleware/auth.js')
const { esSoloLectura, tieneEmpresasAsignadas, can, F } = require('../lib/permissions.js')

const ROL = 'super_consulta'
const A = { id: 10, name: 'Demo Company D',    type: 'comedor',  active: 1 }
const B = { id: 11, name: 'Demo Company A', type: 'comedor',  active: 1 }

const SESION = {
  id: 7, username: 'ana', role: ROL, client_id: A.id, client_name: A.name,
  client_type: A.type, token_version: 3,
}

beforeEach(() => {
  vi.spyOn(repo, 'getSessionState').mockResolvedValue({ active: 1, role: ROL, token_version: 3, last_ip: null, last_seen_at: null })
  vi.spyOn(repo, 'getById').mockResolvedValue({ id: 7, username: 'ana', role: ROL, client_id: null, token_version: 3, full_name: 'Ana' })
  vi.spyOn(repo, 'getClientFlags').mockResolvedValue(null)
  vi.spyOn(repo, 'marcarActividad').mockResolvedValue({})
  vi.spyOn(repo, 'empresasAsignadas').mockResolvedValue([B, A])        // por nombre: Demo Company A, Demo Company D
  vi.spyOn(repo, 'estaAsignada').mockResolvedValue(true)
  vi.spyOn(repo, 'getClientActivo').mockImplementation(async (id) => ({ ...(id === A.id ? A : B), id }))
})
afterEach(() => vi.restoreAllMocks())

describe('banderas del rol', () => {
  it('super_consulta es de solo lectura y de empresas asignadas', () => {
    expect(esSoloLectura(ROL)).toBe(true)
    expect(tieneEmpresasAsignadas(ROL)).toBe(true)
  })

  it('ningún otro rol las lleva (super_admin sigue escribiendo y viendo todo)', () => {
    for (const r of ['super_admin', 'admin_empresa', 'scanner', 'cocina', 'comandas', 'adc']) {
      expect(esSoloLectura(r), r).toBe(false)
      expect(tieneEmpresasAsignadas(r), r).toBe(false)
    }
  })

  it('un rol que no existe no es de solo lectura (no hay nada que cerrar)', () => {
    expect(esSoloLectura('inventado')).toBe(false)
    expect(tieneEmpresasAsignadas(undefined)).toBe(false)
  })
})

describe('qué alcanza el rol', () => {
  const ve = (f) => can({ role: ROL }, f)

  it('NO ve Usuarios ni nada de Operaciones', () => {
    for (const f of [F.USUARIOS, F.DASHBOARD, F.SCANNER, F.COMANDAS, F.CENSO, F.VALES,
                     F.COCINA, F.RECEPCION, F.EXTRAORDINARIOS, F.POS])
      expect(ve(f), f).toBe(false)
  })

  it('SÍ ve Administración, Reportes y Sistema (menos Usuarios)', () => {
    for (const f of [F.CLIENTES, F.SERVICIOS, F.DIETAS, F.PRODUCTOS, F.EMPLEADOS,
                     F.CONSUMO, F.HISTORIAL, F.HISTORIAL_COMANDAS, F.REPORTES,
                     F.CONFIGURACION, F.BITACORA])
      expect(ve(f), f).toBe(true)
  })
})

describe('login: entra a su primera empresa, sin elegir', () => {
  it('toma la primera por nombre', async () => {
    const c = await service.empresaInicial(7)
    expect(c.id).toBe(B.id)
  })

  it('sin empresas asignadas NO entra (403 con el motivo)', async () => {
    repo.empresasAsignadas.mockResolvedValue([])
    await expect(service.empresaInicial(7)).rejects.toMatchObject({ status: 403 })
  })
})

describe('cambio de empresa', () => {
  it('pasa a otra de las suyas y devuelve el payload de esa empresa', async () => {
    const p = await service.cambiarEmpresa(SESION, B.id)
    expect(p.client_id).toBe(B.id)
    expect(p.client_name).toBe(B.name)
    expect(p.role).toBe(ROL)
    expect(repo.estaAsignada).toHaveBeenCalledWith(7, B.id)
  })

  /* 🚨 Es LA validación. El body solo propone: sin esto, cualquiera con el rol
     pediría la empresa que quisiera. */
  it('rechaza (403) una empresa que no tiene asignada', async () => {
    repo.estaAsignada.mockResolvedValue(false)
    await expect(service.cambiarEmpresa(SESION, 99)).rejects.toMatchObject({ status: 403 })
    expect(repo.getClientActivo).not.toHaveBeenCalled()
  })

  it('rechaza (403) una empresa asignada pero dada de baja', async () => {
    repo.getClientActivo.mockResolvedValue(null)
    await expect(service.cambiarEmpresa(SESION, B.id)).rejects.toMatchObject({ status: 403 })
  })

  it('un rol sin empresas asignadas no puede usarlo (403)', async () => {
    await expect(service.cambiarEmpresa({ ...SESION, role: 'adc' }, B.id)).rejects.toMatchObject({ status: 403 })
    expect(repo.estaAsignada).not.toHaveBeenCalled()
  })

  it.each([undefined, null, 'abc', -1, 0, 1.5])('un id no válido (%s) da 400', async (id) => {
    await expect(service.cambiarEmpresa(SESION, id)).rejects.toMatchObject({ status: 400 })
  })

  // Cambiar de empresa no es una vía para resucitar una sesión revocada.
  it('con la cuenta desactivada o la sesión cerrada, 401', async () => {
    repo.getSessionState.mockResolvedValue({ active: 0, role: ROL, token_version: 3 })
    await expect(service.cambiarEmpresa(SESION, B.id)).rejects.toMatchObject({ status: 401 })
    repo.getSessionState.mockResolvedValue({ active: 1, role: ROL, token_version: 4 })
    await expect(service.cambiarEmpresa(SESION, B.id)).rejects.toMatchObject({ status: 401 })
  })
})

describe('renovación: la empresa del token se revalida', () => {
  it('conserva la empresa si sigue asignada', async () => {
    const { payload } = await service.renovar(SESION, '1.1.1.1')
    expect(payload.client_id).toBe(A.id)
  })

  it('si ya no le pertenece, pasa a la primera vigente', async () => {
    repo.estaAsignada.mockResolvedValue(false)
    const { payload } = await service.renovar(SESION, '1.1.1.1')
    expect(payload.client_id).toBe(B.id)
    expect(payload.client_name).toBe(B.name)
  })

  it('si ya no tiene NINGUNA, la sesión muere (401)', async () => {
    repo.estaAsignada.mockResolvedValue(false)
    repo.empresasAsignadas.mockResolvedValue([])
    await expect(service.renovar(SESION, '1.1.1.1')).rejects.toMatchObject({ status: 401 })
  })

  it('un rol de empresa única no consulta user_clients', async () => {
    repo.getSessionState.mockResolvedValue({ active: 1, role: 'comandas', token_version: 3 })
    await service.renovar({ ...SESION, role: 'comandas' }, '1.1.1.1')
    expect(repo.estaAsignada).not.toHaveBeenCalled()
  })
})

describe('alcance de datos: una sola empresa, la del token', () => {
  it('scopeClient ignora el client_id que pida por query o body', () => {
    const req = { user: { role: ROL, client_id: A.id }, query: { client_id: '99' }, body: { client_id: 99 } }
    expect(scopeClient(req)).toBe(A.id)
  })

  it('super_admin sí puede pedir otra (contraste: no se tocó)', () => {
    const req = { user: { role: 'super_admin', client_id: A.id }, query: { client_id: '99' }, body: {} }
    expect(scopeClient(req)).toBe('99')
  })

  it('adminOnly le cierra la puerta', () => {
    let code = null
    adminOnly({ user: { role: ROL } }, { status(c) { code = c; return this }, json() { return this } }, () => {})
    expect(code).toBe(403)
  })
})

describe('solo lectura en el middleware auth', () => {
  const pase = (role) => jwt.sign({ id: 7, username: 'x', role, client_id: A.id }, SECRET)
  const correr = (role, method, baseUrl = '/api/employees') => {
    const req = { method, baseUrl, headers: { authorization: `Bearer ${pase(role)}` } }
    const res = { code: null, body: null,
      status(c) { this.code = c; return this },
      json(b) { this.body = b; return this } }
    let siguio = false
    auth(req, res, () => { siguio = true })
    return { siguio, res }
  }

  it.each(['GET', 'HEAD', 'OPTIONS'])('deja pasar %s', (m) => {
    expect(correr(ROL, m).siguio).toBe(true)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('rechaza %s con 403', (m) => {
    const r = correr(ROL, m)
    expect(r.siguio).toBe(false)
    expect(r.res.code).toBe(403)
    expect(r.res.body.solo_lectura).toBe(true)
  })

  // Su propia cuenta: cerrar sesión, contraseña, segundo factor, cambiar de empresa.
  it('deja pasar un POST a /api/auth', () => {
    expect(correr(ROL, 'POST', '/api/auth').siguio).toBe(true)
    expect(correr(ROL, 'PUT', '/api/auth').siguio).toBe(true)
  })

  it('NO afecta a los demás roles', () => {
    for (const r of ['super_admin', 'admin_empresa', 'adc', 'scanner'])
      expect(correr(r, 'POST').siguio, r).toBe(true)
  })

  it('un token sin firma válida sigue siendo 401', () => {
    const req = { method: 'GET', baseUrl: '/api/x', headers: { authorization: 'Bearer basura' } }
    const res = { code: null, status(c) { this.code = c; return this }, json() { return this } }
    auth(req, res, () => {})
    expect(res.code).toBe(401)
  })
})

/* Guardias por texto sobre lo que no se puede ejecutar sin Express ni base. */
describe('cableado (por texto)', () => {
  const leer = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

  it('el login y el SSO le dan su primera empresa en vez de pedirle una', () => {
    expect(leer('../routes/auth.js')).toMatch(/tieneEmpresasAsignadas\(user\.role\)[\s\S]{0,200}empresaInicial/)
    expect(leer('./sso.service.js')).toMatch(/tieneEmpresasAsignadas\(user\.role\)[\s\S]{0,200}empresaInicial/)
  })

  it('sigue siendo SOLO super_admin quien recibe { need_company }', () => {
    expect(leer('../routes/auth.js')).toMatch(/faltaEmpresa = user\.role === 'super_admin' && !client_id/)
  })

  it('/clients/all sigue reservada a super_admin; las suyas van por /mine/all', () => {
    const r = leer('../routes/clients.js')
    expect(r).toMatch(/router\.get\('\/all',\s*auth,\s*adminOnly/)
    expect(r).toMatch(/router\.get\('\/mine\/all',\s*auth/)
  })

  it('la lista de usuarios no se le abre', () => {
    expect(leer('../routes/users.js')).toMatch(/router\.get\('\/',[\s\S]{0,400}tieneEmpresasAsignadas\(req\.user\.role\)[\s\S]{0,120}403/)
  })

  it('una cuenta de empresas asignadas no guarda client_id (una sola fuente de verdad)', () => {
    const r = leer('../routes/users.js')
    expect(r).toMatch(/varias \? null : \(client_id \|\| null\)/)
    expect(r).toMatch(/clientIdFinal/)
  })
})
