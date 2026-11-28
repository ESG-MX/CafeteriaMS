import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   HORARIOS DE COBRO: quién puede tocar el de qué servicio.

   `schedules` no tiene client_id y los servicios son un catálogo global. Antes
   un admin_empresa podía crear, reescribir o borrar el horario de CUALQUIER
   servicio por su id, incluido uno que su empresa ni tiene: el servicio de otra
   empresa dejaba de existir a esa hora y el cobro rechazaba a su gente.

   ⚠️ El servidor es CommonJS y `vi.mock` no intercepta sus require() internos:
   se espían los métodos del repo cargado con createRequire.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/schedules.repo')
const svc = require('./schedules.service.js')

const MIO = 10          // servicio que SU empresa tiene
const AJENO = 99        // servicio que solo tiene otra empresa
const GESTOR = { id: 5, role: 'admin_empresa', client_id: 3 }
const OPERADOR = { id: 1, role: 'super_admin' }
const HORARIO = { service_type_id: MIO, day_of_week: 1, start_time: '07:00', end_time: '10:00' }

beforeEach(() => {
  vi.spyOn(repo, 'clientHasService').mockImplementation(async (c, s) => c === 3 && s === MIO)
  vi.spyOn(repo, 'getById').mockImplementation(async (id) =>
    Number(id) === 1 ? { id: 1, service_type_id: MIO } : Number(id) === 2 ? { id: 2, service_type_id: AJENO } : null)
  vi.spyOn(repo, 'insert').mockResolvedValue({ lastID: 77 })
  vi.spyOn(repo, 'update').mockResolvedValue(undefined)
  vi.spyOn(repo, 'remove').mockResolvedValue(undefined)
  vi.spyOn(repo, 'listAll').mockResolvedValue([{ id: 1 }, { id: 2 }])
  vi.spyOn(repo, 'listForClient').mockResolvedValue([{ id: 1 }])
})
afterEach(() => vi.restoreAllMocks())

describe('crear', () => {
  it('un gestor crea el horario de un servicio de SU empresa', async () => {
    await expect(svc.create(GESTOR, HORARIO)).resolves.toMatchObject({ id: 77 })
  })

  it('un gestor NO crea el horario de un servicio que su empresa no tiene', async () => {
    await expect(svc.create(GESTOR, { ...HORARIO, service_type_id: AJENO })).rejects.toMatchObject({ status: 403 })
    expect(repo.insert).not.toHaveBeenCalled()
  })

  it('super_admin crea el de cualquier servicio', async () => {
    await svc.create(OPERADOR, { ...HORARIO, service_type_id: AJENO })
    expect(repo.insert).toHaveBeenCalled()
    expect(repo.clientHasService).not.toHaveBeenCalled()
  })

  it('una sesión sin empresa (que no es el operador) se niega', async () => {
    await expect(svc.create({ id: 5, role: 'admin_empresa' }, HORARIO)).rejects.toMatchObject({ status: 403 })
  })

  it('sigue validando el horario (fin <= inicio no cubre ninguna hora)', async () => {
    await expect(svc.create(GESTOR, { ...HORARIO, start_time: '14:00', end_time: '04:00' }))
      .rejects.toMatchObject({ status: 400 })
  })
})

describe('editar', () => {
  it('edita el horario de un servicio de su empresa', async () => {
    await svc.update(GESTOR, 1, HORARIO)
    expect(repo.update).toHaveBeenCalled()
  })

  it('NO edita el horario de un servicio ajeno, por su id', async () => {
    await expect(svc.update(GESTOR, 2, { ...HORARIO, service_type_id: AJENO })).rejects.toMatchObject({ status: 403 })
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('NO lo MUEVE a un servicio ajeno aunque el horario sea suyo', async () => {
    await expect(svc.update(GESTOR, 1, { ...HORARIO, service_type_id: AJENO })).rejects.toMatchObject({ status: 403 })
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('404 si el horario no existe', async () => {
    await expect(svc.update(GESTOR, 404, HORARIO)).rejects.toMatchObject({ status: 404 })
  })
})

describe('borrar', () => {
  it('borra el de su empresa', async () => {
    await svc.remove(GESTOR, 1)
    expect(repo.remove).toHaveBeenCalledWith(1)
  })

  it('NO borra el de un servicio ajeno', async () => {
    await expect(svc.remove(GESTOR, 2)).rejects.toMatchObject({ status: 403 })
    expect(repo.remove).not.toHaveBeenCalled()
  })

  it('super_admin borra cualquiera', async () => {
    await svc.remove(OPERADOR, 2)
    expect(repo.remove).toHaveBeenCalledWith(2)
  })
})

describe('listar', () => {
  it('el operador ve todos; los demás solo los de su empresa', async () => {
    expect(await svc.list(OPERADOR)).toHaveLength(2)
    expect(await svc.list(GESTOR)).toHaveLength(1)
    expect(repo.listForClient).toHaveBeenCalledWith(3)
  })

  it('sin empresa no se lista nada', async () => {
    await expect(svc.list({ id: 5, role: 'admin_empresa' })).rejects.toMatchObject({ status: 403 })
  })
})
