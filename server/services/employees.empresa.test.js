import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   EMPLEADOS: las escrituras por id deben ser de la empresa de quien llama.

   Tres caminos escribían por id sin comprobar la empresa:
   · PUT /employees/:id — la ruta leía al empleado con el scope pero TRAGABA el
     403 (`.catch(() => null)`) y el UPDATE no filtra por empresa: un admin de la
     A reescribía, daba de baja y MOVÍA A SU EMPRESA a un empleado de la B.
   · PUT /employees/:id/services y POST /employees/services/bulk — el MERGE casa
     por (empleado, servicio): un admin de A podía dejar `enabled=0` en la
     plantilla de B y el cobro de B la rechazaba.

   ⚠️ El servidor es CommonJS: se espían los métodos del repo (createRequire).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/employees.repo')
const svc = require('./employees.service.js')

const MIA = 1
const OTRA = 2
const CUERPO = { employee_number: 'A100', name: 'Juan', active: 0 }

beforeEach(() => {
  // El empleado 7 es de la empresa MIA; el 8, de la OTRA
  vi.spyOn(repo, 'getClientIdOf').mockImplementation(async (id) =>
    Number(id) === 7 ? { client_id: MIA } : Number(id) === 8 ? { client_id: OTRA } : null)
  vi.spyOn(repo, 'update').mockResolvedValue(undefined)
  vi.spyOn(repo, 'upsertAccess').mockResolvedValue(undefined)
  vi.spyOn(repo, 'upsertAccessBatch').mockResolvedValue(0)
  vi.spyOn(repo, 'idsDeEmpresa').mockImplementation(async (ids) =>
    new Set(ids.map(Number).filter((i) => i === 7)))
  vi.spyOn(repo, 'findActiveByExternalId').mockResolvedValue(null)
  vi.spyOn(repo, 'getByIdWithClient').mockResolvedValue(null)
  vi.spyOn(repo, 'setExternalId').mockResolvedValue(undefined)
})
afterEach(() => vi.restoreAllMocks())

describe('PUT /employees/:id', () => {
  it('un admin NO puede reescribir, dar de baja ni mover a un empleado de otra empresa', async () => {
    await expect(svc.update({ id: 8, clientId: MIA, body: CUERPO, role: 'admin_empresa', scope: MIA }))
      .rejects.toMatchObject({ status: 403 })
    expect(repo.update).not.toHaveBeenCalled()
  })

  it('sí edita a un empleado de su propia empresa', async () => {
    await svc.update({ id: 7, clientId: MIA, body: CUERPO, role: 'admin_empresa', scope: MIA })
    expect(repo.update).toHaveBeenCalledWith(7, expect.objectContaining({ client_id: MIA, active: 0 }))
  })

  it('un id que no existe da 404 (no se escribe en el vacío)', async () => {
    await expect(svc.update({ id: 999, clientId: MIA, body: CUERPO, role: 'admin_empresa', scope: MIA }))
      .rejects.toMatchObject({ status: 404 })
  })

  it('super_admin (sin scope) puede con cualquiera', async () => {
    await svc.update({ id: 8, clientId: OTRA, body: CUERPO, role: 'super_admin', scope: null })
    expect(repo.update).toHaveBeenCalled()
  })
})

describe('PUT /employees/:id/services', () => {
  it('NO escribe accesos de un empleado de otra empresa', async () => {
    await expect(svc.saveServices(8, { service_type_id: 2, enabled: 0 }, MIA))
      .rejects.toMatchObject({ status: 403 })
    expect(repo.upsertAccess).not.toHaveBeenCalled()
  })

  it('escribe los de su propio empleado', async () => {
    await svc.saveServices(7, { service_type_id: 2, enabled: 0 }, MIA)
    expect(repo.upsertAccess).toHaveBeenCalledTimes(1)
  })
})

describe('POST /employees/services/bulk', () => {
  it('rechaza TODO el lote si trae un solo empleado ajeno', async () => {
    await expect(svc.bulkServices([
      { employee_id: 7, service_type_id: 2, enabled: 1 },
      { employee_id: 8, service_type_id: 2, enabled: 0 },
    ], MIA)).rejects.toMatchObject({ status: 403 })
    expect(repo.upsertAccessBatch).not.toHaveBeenCalled()
  })

  it('guarda el lote cuando todos son de su empresa', async () => {
    await svc.bulkServices([{ employee_id: 7, service_type_id: 2, enabled: 1 }], MIA)
    expect(repo.upsertAccessBatch).toHaveBeenCalledTimes(1)
  })

  it('super_admin (sin scope) no consulta pertenencia', async () => {
    await svc.bulkServices([{ employee_id: 8, service_type_id: 2, enabled: 1 }], null)
    expect(repo.idsDeEmpresa).not.toHaveBeenCalled()
    expect(repo.upsertAccessBatch).toHaveBeenCalled()
  })
})

describe('las rutas pasan el scope de la sesión', () => {
  it('employees.js manda scopeClient(req) a update, saveServices y bulkServices', async () => {
    const fs = await import('node:fs')
    const path = await import('node:path')
    const src = fs.readFileSync(path.join(__dirname, '../routes/employees.js'), 'utf8')
    expect(src).toMatch(/service\.update\(\{[^}]*scope:\s*scopeClient\(req\)/)
    expect(src).toMatch(/service\.saveServices\([^)]*scopeClient\(req\)\)/)
    expect(src).toMatch(/service\.bulkServices\([^)]*scopeClient\(req\)\)/)
  })
})
