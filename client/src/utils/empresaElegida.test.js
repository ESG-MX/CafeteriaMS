import { describe, it, expect } from 'vitest'
import {
  leerElegida, textoDeElegida, empresaVigente, sigueAsignada, LLAVE_EMPRESA_ELEGIDA,
  clientIdInicial, conEmpresaElegida,
} from './empresaElegida'

/* La empresa que una cuenta de empresas asignadas elige en la pantalla. Lo caro
   aquí es que una elección vieja, ajena o alterada se tome por buena: acabaría
   consultando una empresa distinta a la que dice el menú. */

const guardado = (usuario, id, name = 'X') => JSON.stringify({ usuario, id, name })

describe('leerElegida', () => {
  it('lee lo que escribió textoDeElegida (ida y vuelta)', () => {
    const t = textoDeElegida(7, { id: 19, name: 'Demo Company E' })
    expect(leerElegida(t, 7)).toEqual({ id: 19, name: 'Demo Company E' })
  })

  it('🚨 lo guardado por OTRO usuario no vale (máquina compartida)', () => {
    expect(leerElegida(guardado(8, 19), 7)).toBeNull()
  })

  it.each([null, undefined, '', 'no es json', '{}', '[]', 'null'])('sin datos útiles (%s) = no se eligió nada', (t) => {
    expect(leerElegida(t, 7)).toBeNull()
  })

  it.each([0, -1, 'abc', 1.5, null, undefined])('un id inválido (%s) se descarta', (id) => {
    expect(leerElegida(guardado(7, id), 7)).toBeNull()
  })

  it('sin usuario no hay de quién leer', () => {
    expect(leerElegida(guardado(7, 19), null)).toBeNull()
    expect(leerElegida(guardado(7, 19), undefined)).toBeNull()
  })

  it('el id guardado como texto se normaliza a número', () => {
    expect(leerElegida(guardado(7, '19'), 7)).toMatchObject({ id: 19 })
  })

  it('un nombre que no sea texto queda vacío, no rompe', () => {
    expect(leerElegida(JSON.stringify({ usuario: 7, id: 19, name: { x: 1 } }), 7)).toEqual({ id: 19, name: '' })
  })
})

describe('textoDeElegida', () => {
  it('sin empresa (o id inválido) devuelve null = borrar', () => {
    expect(textoDeElegida(7, null)).toBeNull()
    expect(textoDeElegida(7, { id: 0 })).toBeNull()
    expect(textoDeElegida(7, { id: 'abc' })).toBeNull()
  })
  it('sin usuario no escribe nada', () => {
    expect(textoDeElegida(undefined, { id: 19 })).toBeNull()
  })
})

describe('empresaVigente', () => {
  const deToken = { id: 3, name: 'Demo Company A' }

  it('sin elección, la del token', () => {
    expect(empresaVigente({ guardada: null, deToken })).toEqual({ id: 3, name: 'Demo Company A' })
  })
  it('con elección, la elegida (y su nombre)', () => {
    expect(empresaVigente({ guardada: { id: 19, name: 'Demo Company E' }, deToken })).toEqual({ id: 19, name: 'Demo Company E' })
  })
  it('elegida sin nombre guardado: no deja el menú en blanco, usa el del token', () => {
    expect(empresaVigente({ guardada: { id: 19, name: '' }, deToken }).name).toBe('Demo Company A')
  })
  it('sin token ni elección no inventa un id', () => {
    expect(empresaVigente({ guardada: null, deToken: null }).id).toBeNull()
  })
})

describe('sigueAsignada', () => {
  const asignadas = [{ id: 3 }, { id: '19' }]

  it('sin elección no hay nada que invalidar', () => {
    expect(sigueAsignada(null, asignadas)).toBe(true)
  })
  it('una elegida que sigue en la lista vale', () => {
    expect(sigueAsignada({ id: 19 }, asignadas)).toBe(true)
  })
  it('🚨 una asignación retirada deja de valer', () => {
    expect(sigueAsignada({ id: 78 }, asignadas)).toBe(false)
  })
  it('sin lista no se da por buena', () => {
    expect(sigueAsignada({ id: 19 }, null)).toBe(false)
    expect(sigueAsignada({ id: 19 }, [])).toBe(false)
  })
})

describe('clientIdInicial — con qué empresa arranca una pantalla', () => {
  it('super_admin arranca en «todas» (vacío), como siempre', () => {
    expect(clientIdInicial({ esAdmin: true, elegida: 19, deToken: 3 })).toBe('')
  })
  it('empresas asignadas: la elegida, y si no hay, la del token — nunca vacío', () => {
    expect(clientIdInicial({ esAdmin: false, elegida: '19', deToken: 3 })).toBe('19')
    expect(clientIdInicial({ esAdmin: false, elegida: null, deToken: 3 })).toBe('3')
  })
  it('un rol de una sola empresa usa la de su token', () => {
    expect(clientIdInicial({ esAdmin: false, elegida: null, deToken: 7 })).toBe('7')
  })
  it('sin nada válido, vacío (no inventa un id)', () => {
    expect(clientIdInicial({ esAdmin: false, elegida: 'abc', deToken: null })).toBe('')
  })
})

describe('conEmpresaElegida — todo GET de esta cuenta lleva la empresa', () => {
  it('agrega client_id a un GET sin params', () => {
    expect(conEmpresaElegida({ method: 'get', url: '/purchases' }, 19).params).toEqual({ client_id: 19 })
  })
  it('conserva los params que ya traía', () => {
    const c = conEmpresaElegida({ url: '/audit', params: { page: 2 } }, 19)
    expect(c.params).toEqual({ page: 2, client_id: 19 })
  })
  it('sin method se toma como GET (axios lo completa después)', () => {
    expect(conEmpresaElegida({ url: '/x' }, 19).params.client_id).toBe(19)
  })
  it('🚨 lo que la pantalla manda por su cuenta GANA (en params)', () => {
    const c = conEmpresaElegida({ url: '/purchases', params: { client_id: '3' } }, 19)
    expect(c.params.client_id).toBe('3')
  })
  it('lo que va en la URL también gana', () => {
    const c = { url: '/comandas/report?client_id=3&from=2026-10-01' }
    expect(conEmpresaElegida(c, 19)).toBe(c)
  })
  it('un client_id vacío en params se completa (vacío = no mandó nada)', () => {
    expect(conEmpresaElegida({ url: '/x', params: { client_id: '' } }, 19).params.client_id).toBe(19)
  })
  it('funciona con URLSearchParams', () => {
    const c = conEmpresaElegida({ url: '/x', params: new URLSearchParams({ from: '2026-10-01' }) }, 19)
    expect(c.params.get('client_id')).toBe('19')
    expect(c.params.get('from')).toBe('2026-10-01')
  })
  it('no toca los parámetros originales (devuelve copia)', () => {
    const params = { page: 1 }
    conEmpresaElegida({ url: '/x', params }, 19)
    expect(params).toEqual({ page: 1 })
  })
  it.each(['post', 'put', 'patch', 'delete'])('no toca un %s', (m) => {
    const c = { method: m, url: '/x' }
    expect(conEmpresaElegida(c, 19)).toBe(c)
  })
  it('/auth/* queda fuera', () => {
    for (const url of ['/auth/me', 'auth/renew', '/auth']) {
      const c = { method: 'get', url }
      expect(conEmpresaElegida(c, 19), url).toBe(c)
    }
  })
  it('una ruta que solo EMPIEZA parecido a auth sí lleva la empresa', () => {
    expect(conEmpresaElegida({ url: '/authors' }, 19).params.client_id).toBe(19)
  })
  it('sin empresa elegida no hace nada', () => {
    const c = { url: '/x' }
    expect(conEmpresaElegida(c, null)).toBe(c)
    expect(conEmpresaElegida(c, 'abc')).toBe(c)
  })
})

it('la llave de almacenamiento es estable', () => {
  expect(LLAVE_EMPRESA_ELEGIDA).toBe('cms_empresa_elegida')
})
