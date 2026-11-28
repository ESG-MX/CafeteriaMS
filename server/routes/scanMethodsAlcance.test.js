import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/* GET /clients/:id/scan-methods solo tenía `auth`: cualquier sesión leía los métodos
   de cobro habilitados de CUALQUIER empresa. Hoy tiene el mismo alcance que
   GET /clients/:id. La ruta es delgada (no hay Express en las pruebas), así que se
   vigila por texto, como clients.test.js. */

const src = fs.readFileSync(path.join(__dirname, 'clients.js'), 'utf8')
const bloque = src.slice(src.indexOf("router.get('/:id/scan-methods'"), src.indexOf("router.put('/:id/scan-methods/:method'"))

describe('GET /clients/:id/scan-methods', () => {
  it('acota por empresa: super_admin libre, empresas asignadas por user_clients, el resto por su token', () => {
    expect(bloque).toMatch(/role !== 'super_admin'/)
    expect(bloque).toMatch(/tieneEmpresasAsignadas\(req\.user\.role\)/)
    expect(bloque).toMatch(/estaAsignada\(req\.user\.id, idDe\(req\)\)/)
    expect(bloque).toMatch(/Number\(scopeClient\(req\)\) !== idDe\(req\)/)
    expect(bloque).toMatch(/403/)
  })

  it('la consulta al servicio va DESPUÉS de la comprobación', () => {
    expect(bloque.indexOf('403')).toBeLessThan(bloque.indexOf('service.scanMethods'))
  })
})
