import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/* Lo que no se ve al probar el servicio: que la RUTA exija sesión y el permiso de reportes. Si alguien la
   quita, el endpoint queda abierto y ninguna otra prueba lo nota (la API se puede llamar sin navegador). */
const ruta = readFileSync(join(import.meta.dirname, 'placa.js'), 'utf8')
const index = readFileSync(join(import.meta.dirname, '..', 'index.js'), 'utf8')

describe('ruta de la placa mensual', () => {
  it('exige sesión', () => expect(ruta).toContain('router.use(auth)'))
  it('🚨 los DOS reportes exigen el permiso de REPORTES (el ADC y el operador; un kiosco o un gestor no los bajan)', () => {
    expect(ruta).toMatch(/router\.get\('\/mensual', requireFeature\(F\.REPORTES\)/)
    expect(ruta).toMatch(/router\.get\('\/detallado', requireFeature\(F\.REPORTES\)/)
  })
  it('la descarga se audita (sale del sistema un entregable con cifras que se facturan)', () => {
    expect(ruta).toContain("action: 'report.download'")
  })
  it('está montada en /api/placa', () => expect(index).toContain("app.use('/api/placa'"))
})
