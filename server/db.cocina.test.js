import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   LA MIGRACIÓN DEL ROL `cocina` (server/db.js).

   Sin base en las pruebas, un SQL mal escrito no truena en ninguna otra: se vería
   en el arranque de un entorno real, con cuentas de terminal ya movidas de más o
   sin mover. Esto lee el texto de db.js —igual que db.schema.test.js— y fija lo
   que no puede cambiar sin que alguien lo decida:

   · El CHECK de users.role admite `cocina`, en la creación y en la migración.
   · La migración de DATOS va después del CHECK (si no, el UPDATE lo violaría).
   · Mueve solo unidades que son EXACTAMENTE 'hospital': en una dual
     ('comedor,hospital') una cuenta scanner es ambigua y la reasigna un admin.
   · Corre UNA sola vez (bandera en app_meta).
───────────────────────────────────────────────────────────────────────── */

const fuente = readFileSync(new URL('./db.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

const bloqueCocina = (() => {
  const ini = fuente.indexOf("const cocinaMigrada")
  const fin = fuente.indexOf("/* Migración: el CHECK de client_scan_methods", ini)
  return ini >= 0 && fin > ini ? fuente.slice(ini, fin) : ''
})()

describe('CHECK de users.role', () => {
  it('la creación de la tabla admite cocina', () => {
    expect(fuente).toMatch(/CHECK\(role IN \([^)]*'cocina'[^)]*\)\)/)
  })

  it('la migración del CHECK admite cocina y se dispara si falta', () => {
    expect(fuente).toMatch(/CHECK \(role IN \([^)]*'cocina'[^)]*\)\);/)
    expect(fuente).toContain("cc.definition NOT LIKE '%cocina%'")
  })
})

describe('migración de las cuentas scanner de hospital → cocina', () => {
  it('existe y se encontró el bloque (si no, esta prueba se quedó ciega)', () => {
    expect(bloqueCocina.length).toBeGreaterThan(200)
  })

  it('va DESPUÉS de la migración del CHECK', () => {
    expect(fuente.indexOf('CK_users_role')).toBeGreaterThan(-1)
    expect(fuente.indexOf('const cocinaMigrada')).toBeGreaterThan(fuente.indexOf('CK_users_role'))
  })

  it('corre una sola vez: bandera en app_meta', () => {
    expect(bloqueCocina).toContain("meta_key='cocina_role_v1'")
    expect(bloqueCocina).toMatch(/if \(!cocinaMigrada\)/)
    expect(bloqueCocina).toContain("INSERT INTO app_meta")
  })

  /* 🚨 La razón de ser de esta prueba: con LIKE '%hospital%' una unidad dual
     también casaría y su terminal de COBRO quedaría convertida en cocina. */
  it("solo mueve unidades EXACTAMENTE 'hospital'", () => {
    expect(bloqueCocina).toMatch(/WHERE type='hospital'/)
    expect(bloqueCocina).not.toMatch(/LIKE/i)
  })

  it('solo mueve cuentas scanner, y a cocina', () => {
    expect(bloqueCocina).toMatch(/UPDATE users SET role='cocina'/)
    expect(bloqueCocina).toMatch(/role='scanner'/)
  })
})
