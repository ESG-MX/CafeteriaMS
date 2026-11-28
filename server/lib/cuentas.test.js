import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { normalizarCuenta } = require('./cuentas.js')

/* ─────────────────────────────────────────────────────────────────────────
   CUENTAS NOMINALES — quién lleva nombre y correo.

   Existe para que una acción se pueda atribuir a una PERSONA: el comprobante
   de recepción de charolas (Frente 3) y el ruteo a SSO dependen de esto.
───────────────────────────────────────────────────────────────────────── */

describe('cuentas de persona', () => {
  it('exige el nombre', () => {
    expect(() => normalizarCuenta({ role: 'adc', full_name: '' }))
      .toThrow(/nombre/i)
  })

  it('un nombre de dos letras no alcanza', () => {
    expect(() => normalizarCuenta({ role: 'comandas', full_name: 'Al' })).toThrow()
  })

  // Mismo criterio que el censo: los espacios de más son fuente de duplicados.
  it('colapsa espacios internos y recorta', () => {
    const { full_name } = normalizarCuenta({ role: 'adc', full_name: '  Juan   Pérez  ' })
    expect(full_name).toBe('Juan Pérez')
  })

  it('conserva los acentos', () => {
    expect(normalizarCuenta({ role: 'adc', full_name: 'José Gómez' }).full_name)
      .toBe('José Gómez')
  })
})

describe('kioscos', () => {
  /* 🚨 Un kiosco NO es una persona. Si pudiera llevar nombre, el comprobante de
     recepción atribuiría una entrega a una máquina como si fuera alguien. */
  it('no llevan nombre ni correo, aunque se manden', () => {
    expect(normalizarCuenta({ role: 'scanner', full_name: 'Cocina 1', email: 'a@b.com' }))
      .toEqual({ full_name: null, email: null })
  })

  // La terminal de cocina es un kiosco igual que la de cobro: sale de `tipo`.
  it.each(['scanner', 'cocina'])('%s: no lleva nombre ni correo', (role) => {
    expect(normalizarCuenta({ role, full_name: 'Terminal', email: 'a@b.com' }))
      .toEqual({ full_name: null, email: null })
    expect(() => normalizarCuenta({ role })).not.toThrow()
  })

  it('no exigen nombre (no aplica el requisito)', () => {
    expect(() => normalizarCuenta({ role: 'scanner' })).not.toThrow()
  })
})

describe('correo', () => {
  const conCorreo = (email) => normalizarCuenta({ role: 'adc', full_name: 'Ana Ruiz', email })

  it('es opcional', () => {
    expect(conCorreo(undefined).email).toBeNull()
  })

  // Se guarda en minúsculas para que el índice único no dependa de la colación.
  it('se normaliza a minúsculas', () => {
    expect(conCorreo('  Ana.Ruiz@cafeteria.example ').email).toBe('ana.ruiz@cafeteria.example')
  })

  it('rechaza lo que claramente no es un correo', () => {
    for (const malo of ['ana', 'ana@', '@operador.com', 'ana ruiz@operador.com', 'ana@operador'])
      expect(() => conCorreo(malo), `debió rechazar "${malo}"`).toThrow(/correo/i)
  })

  /* Una cuenta del cliente PUEDE traer correo, pero eso no la vuelve del tenant:
     el ruteo a SSO se decide por el TIPO de cuenta, no por tener correo. */
  it('una cuenta de cliente admite correo sin volverse del tenant', () => {
    const r = normalizarCuenta({ role: 'admin_empresa', full_name: 'Luis Mora', email: 'luis@hospital.mx' })
    expect(r.email).toBe('luis@hospital.mx')
  })
})
