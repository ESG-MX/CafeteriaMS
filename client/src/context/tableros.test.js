import { describe, it, expect } from 'vitest'
import { tablerosDe } from './tableros'

/* ─────────────────────────────────────────────────────────────────────────
   TABLEROS POR MÓDULO.

   El dispatcher de Dashboard.jsx elegía UN tablero por tipo de unidad. Una
   unidad dual necesita los dos, en pestañas, y cada rol debe ver los suyos.
───────────────────────────────────────────────────────────────────────── */

const sesion = (role, client_type, extra = {}) => ({ role, client_type, ...extra })
const DUAL = 'comedor,hospital'

describe('unidades de un solo módulo: el tablero de siempre', () => {
  it.each([
    ['comedor', ['comedor']],
    ['hospital', ['hospital']],
    ['retail', ['retail']],
  ])('%s → %j, para cualquier rol con tablero', (tipo, esperado) => {
    for (const rol of ['super_admin', 'admin_empresa', 'comandas', 'adc'])
      expect(tablerosDe(sesion(rol, tipo)), `${rol} · ${tipo}`).toEqual(esperado)
  })

  // El dispatcher viejo no miraba qué pantallas veía el rol: un rol de hospital
  // en una unidad de comedor caía en el tablero de comedor, y lo sigue haciendo.
  it('un rol ajeno al módulo sigue viendo el de su unidad', () => {
    expect(tablerosDe(sesion('comandas', 'comedor'))).toEqual(['comedor'])
    expect(tablerosDe(sesion('comandas', 'retail'))).toEqual(['retail'])
  })
})

describe('unidad dual: una pestaña por módulo, según el rol', () => {
  it.each(['super_admin', 'admin_empresa', 'adc'])('%s ve los dos tableros', (rol) => {
    expect(tablerosDe(sesion(rol, DUAL))).toEqual(['comedor', 'hospital'])
  })

  it('el capturista de comandas ve SOLO el de hospital', () => {
    expect(tablerosDe(sesion('comandas', DUAL))).toEqual(['hospital'])
  })

  it('el orden no depende de cómo se guardó el texto', () => {
    expect(tablerosDe(sesion('adc', 'hospital,comedor'))).toEqual(['comedor', 'hospital'])
  })

  // Las banderas (censo, dietas) no deciden qué tablero hay: es del módulo.
  it('las banderas de hospital no cambian las pestañas', () => {
    expect(tablerosDe(sesion('admin_empresa', DUAL, { uses_census: 1, manages_diets: 1 })))
      .toEqual(['comedor', 'hospital'])
  })
})

describe('bordes', () => {
  it('sin sesión no hay tableros', () => {
    expect(tablerosDe(null)).toEqual([])
    expect(tablerosDe(undefined)).toEqual([])
  })

  // Dashboard.jsx cae en el de comedor, como hacía el dispatcher viejo.
  it.each([[undefined], [null], [''], ['inventado']])('sin tipo de unidad (%j) no hay tableros', (tipo) => {
    expect(tablerosDe(sesion('super_admin', tipo))).toEqual([])
  })
})
