import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   LA PLANTILLA DE LA HUELLA NO SALE EN LAS LISTAS DE EMPLEADOS.

   Las consultas usaban `e.*`: la plantilla biométrica (NVARCHAR(MAX)) de CADA
   empleado viajaba a quien tuviera la pantalla de Empleados —el admin de la
   empresa— en GET /employees, GET /employees/:id y la lista con servicios. Solo la
   necesita el cobro biométrico, que la pide por /employees/biometric-templates.

   ⚠️ El servidor es CommonJS: se espían los métodos del repo (createRequire).
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/employees.repo')
const svc = require('./employees.service.js')

const FILA = { id: 7, client_id: 1, employee_number: 'A100', name: 'Juan', active: 1,
               has_biometric: 1, biometric_template: 'WSQ-BASE64-MUY-LARGO' }

beforeEach(() => {
  vi.spyOn(repo, 'listWithClient').mockResolvedValue([{ ...FILA }, { ...FILA, id: 8 }])
  vi.spyOn(repo, 'getByIdWithClient').mockResolvedValue({ ...FILA })
  vi.spyOn(repo, 'accessByEmployee').mockResolvedValue([])
})
afterEach(() => vi.restoreAllMocks())

describe('lista y detalle', () => {
  it('GET /employees: ninguna fila lleva biometric_template (aunque la consulta la trajera)', async () => {
    const filas = await svc.list(1)
    expect(filas).toHaveLength(2)
    for (const f of filas) {
      expect(f).not.toHaveProperty('biometric_template')
      expect(f.has_biometric).toBe(1)               // sí se dice SI la tiene, para la pantalla
    }
  })

  it('GET /employees/:id tampoco', async () => {
    const e = await svc.getOne(7, 1)
    expect(e).not.toHaveProperty('biometric_template')
    expect(e.has_biometric).toBe(1)
  })

  it('la verificación de empresa sigue funcionando', async () => {
    await expect(svc.getOne(7, 2)).rejects.toMatchObject({ status: 403 })
  })
})

describe('la consulta', () => {
  it('lista columnas explícitas: no `e.*` ni la plantilla en bruto', () => {
    expect(repo.COLUMNAS_EMPLEADO).not.toMatch(/\be\.\*/)
    // solo aparece dentro del CASE que la reduce a 0/1
    expect(repo.COLUMNAS_EMPLEADO).toMatch(/CASE WHEN e\.biometric_template IS NULL THEN 0 ELSE 1 END AS has_biometric/)
    expect(repo.COLUMNAS_EMPLEADO.replace(/CASE WHEN[^,]*has_biometric/, '')).not.toMatch(/biometric_template/)
  })

  it('el repo ya no hace SELECT e.* sobre employees', () => {
    const src = fs.readFileSync(path.join(__dirname, '../repositories/employees.repo.js'), 'utf8')
    expect(src).not.toMatch(/SELECT\s+e\.\*/)
  })
})

describe('GET /employees/biometric-templates', () => {
  it('solo el feature del COBRO (scanner): el admin de la empresa no la baja', () => {
    const src = fs.readFileSync(path.join(__dirname, '../routes/employees.js'), 'utf8')
    expect(src).toMatch(/router\.get\('\/biometric-templates',\s*requireFeature\(F\.SCANNER\)/)
    expect(src).not.toMatch(/biometric-templates',\s*requireFeature\(F\.EMPLEADOS/)
  })

  it('y la pantalla de Empleados usa has_biometric, no la plantilla', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../client/src/pages/empleados/ModalEmpleado.jsx'), 'utf8')
    expect(src).toMatch(/emp\?\.has_biometric/)
    expect(src).not.toMatch(/emp\?\.biometric_template/)
  })
})
