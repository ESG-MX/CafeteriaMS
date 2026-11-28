import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

/* Lo que el hook y el layout deciden no se puede probar en `node` (vitest no monta
   React). Esto guarda POR TEXTO las dos cosas que, si se pierden, no truenan en el
   build y no se ven hasta que alguien consulta la empresa equivocada. */

const src = (...p) => fs.readFileSync(path.resolve(__dirname, '..', ...p), 'utf8')

describe('lista de empresas por rol', () => {
  const hook = src('hooks', 'useClients.js')

  it('🚨 useClients pide la lista por rol (urlDeEmpresas), no /clients a secas', () => {
    expect(hook).toContain('urlDeEmpresas(role)')
    expect(hook).not.toMatch(/api\.get\('\/clients'\)/)
  })

  it('descarta una elección que ya no está entre las asignadas (se valida contra la lista COMPLETA)', () => {
    expect(hook).toContain('sigueAsignada(guardada, r.data)')
    expect(hook).toContain('elegir(null)')
  })
})

describe('el layout', () => {
  const layout = src('layout', 'AppLayout.jsx')

  it('ya no dibuja el cambiador de la barra superior', () => {
    expect(layout).not.toContain('CambiadorEmpresa')
    expect(fs.existsSync(path.resolve(__dirname, '..', 'components', 'CambiadorEmpresa.jsx'))).toBe(false)
  })

  it('el nombre de la empresa del menú sigue a la elegida, no al token', () => {
    expect(layout).toContain('empresa.nombre')
    expect(layout).not.toMatch(/\{session\.client_name\}<\/div>/)
  })

  it('🚨 con otra empresa elegida no se muestra el logo del token (sería el de otra empresa)', () => {
    expect(layout).toMatch(/empresa\.elegida \? null : logoDeCliente\(/)
  })
})

describe('el almacén de la elección', () => {
  const hook = src('hooks', 'useEmpresaElegida.js')

  it('vive en sessionStorage (por pestaña), no en localStorage: una elección vieja no debe sobrevivir', () => {
    expect(hook).toContain('sessionStorage')
    expect(hook).not.toContain('localStorage')
  })

  it('solo hace algo para roles con empresas asignadas', () => {
    expect(hook).toContain('tieneEmpresasAsignadas(session?.role)')
    expect(hook).toMatch(/activo \? leerElegida/)
  })
})
