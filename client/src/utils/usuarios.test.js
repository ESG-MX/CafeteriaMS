import { describe, it, expect } from 'vitest'
import { filtrarPorEmpresa, buscarPorUsuario, filtrarUsuarios, hayFiltro } from './usuarios'

const U = [
  { id: 1, username: 'ADC_CompanyC',   client_id: 2 },
  { id: 2, username: 'Admin_CompanyC', client_id: 2 },
  { id: 3, username: 'ADC_DUAL',      client_id: 132 },
  { id: 4, username: 'GB_ESG',        client_id: null },   // Super Admin: sin empresa
]

describe('filtrarPorEmpresa', () => {
  it('sin empresa elegida devuelve todos', () => {
    expect(filtrarPorEmpresa(U, '')).toHaveLength(4)
    expect(filtrarPorEmpresa(U, null)).toHaveLength(4)
    expect(filtrarPorEmpresa(U, undefined)).toHaveLength(4)
  })

  it('con empresa devuelve solo las cuentas de esa unidad', () => {
    expect(filtrarPorEmpresa(U, 2).map(u => u.id)).toEqual([1, 2])
  })

  it('acepta el id como texto o como número (el selector lo entrega de las dos formas)', () => {
    expect(filtrarPorEmpresa(U, '132').map(u => u.id)).toEqual([3])
    expect(filtrarPorEmpresa(U, 132).map(u => u.id)).toEqual([3])
  })

  it('las cuentas del operador (sin empresa) no salen al filtrar por una unidad', () => {
    expect(filtrarPorEmpresa(U, 2).some(u => u.client_id == null)).toBe(false)
  })

  it('una empresa sin cuentas da lista vacía', () => {
    expect(filtrarPorEmpresa(U, 999)).toEqual([])
  })

  it('no confunde ids que solo se parecen (1 vs 13)', () => {
    const lista = [{ id: 1, client_id: 1 }, { id: 2, client_id: 13 }]
    expect(filtrarPorEmpresa(lista, 1).map(u => u.id)).toEqual([1])
  })
})

describe('buscarPorUsuario', () => {
  const L = [
    { id: 1, username: 'ADC_CompanyC',   full_name: 'Juan Pérez',  email: null },
    { id: 2, username: 'Admin_CompanyA', full_name: null,          email: null },
    { id: 3, username: 'LuzMa_GB',      full_name: 'María Luz',   email: 'luz@operador.com' },
  ]

  it('texto vacío o solo espacios devuelve todos', () => {
    expect(buscarPorUsuario(L, '')).toHaveLength(3)
    expect(buscarPorUsuario(L, '   ')).toHaveLength(3)
    expect(buscarPorUsuario(L, null)).toHaveLength(3)
  })

  it('busca en el nombre de usuario sin distinguir mayúsculas', () => {
    expect(buscarPorUsuario(L, 'adc_comp').map(u => u.id)).toEqual([1])
  })

  it('busca en el nombre de la persona e ignora acentos', () => {
    expect(buscarPorUsuario(L, 'perez').map(u => u.id)).toEqual([1])
    expect(buscarPorUsuario(L, 'maria').map(u => u.id)).toEqual([3])
  })

  it('busca en el correo', () => {
    expect(buscarPorUsuario(L, 'operador.com').map(u => u.id)).toEqual([3])
  })

  it('cuentas sin nombre ni correo (kioscos) no truenan', () => {
    expect(buscarPorUsuario(L, 'companya').map(u => u.id)).toEqual([2])
  })

  it('sin coincidencias da lista vacía', () => {
    expect(buscarPorUsuario(L, 'zzz')).toEqual([])
  })
})

describe('filtrarUsuarios (empresa + texto)', () => {
  const L = [
    { id: 1, username: 'ADC_CompanyC',  client_id: 2 },
    { id: 2, username: 'Admin_CompanyC', client_id: 2 },
    { id: 3, username: 'ADC_DUAL',     client_id: 132 },
  ]

  it('la empresa acota y el texto afina dentro de ella', () => {
    expect(filtrarUsuarios(L, { empresa: 2, texto: 'adc' }).map(u => u.id)).toEqual([1])
  })

  it('el texto no trae cuentas de otra empresa', () => {
    expect(filtrarUsuarios(L, { empresa: 2, texto: 'dual' })).toEqual([])
  })

  it('sin filtros devuelve todos', () => {
    expect(filtrarUsuarios(L)).toHaveLength(3)
  })
})

describe('hayFiltro', () => {
  it('detecta empresa o texto', () => {
    expect(hayFiltro({ empresa: '', texto: '' })).toBe(false)
    expect(hayFiltro({ empresa: '', texto: '  ' })).toBe(false)
    expect(hayFiltro({ empresa: '5', texto: '' })).toBe(true)
    expect(hayFiltro({ empresa: '', texto: 'adc' })).toBe(true)
    expect(hayFiltro()).toBe(false)
  })
})
