import { describe, it, expect } from 'vitest'
import { porTipo, urlDeEmpresas } from './clientes.js'
import { puedeElegirEmpresa } from '../context/permissions.js'

describe('urlDeEmpresas — el universo que se OFRECE en el selector', () => {
  it('🚨 una cuenta de empresas asignadas pide SOLO las suyas', () => {
    expect(urlDeEmpresas('super_consulta')).toBe('/clients/mine')
  })
  it.each(['super_admin', 'admin_empresa', 'adc', 'comandas', 'scanner', 'cocina', undefined, 'inventado'])(
    'el resto (%s) conserva /clients', (rol) => {
      expect(urlDeEmpresas(rol)).toBe('/clients')
    })
})

describe('puedeElegirEmpresa — NO es "es administrador"', () => {
  it('super_admin y super_consulta eligen; nadie más', () => {
    expect(puedeElegirEmpresa('super_admin')).toBe(true)
    expect(puedeElegirEmpresa('super_consulta')).toBe(true)
    for (const r of ['admin_empresa', 'adc', 'comandas', 'scanner', 'cocina', undefined, null, 'inventado'])
      expect(puedeElegirEmpresa(r), String(r)).toBe(false)
  })
})

/* Un selector de empresa que ofrece la unidad equivocada deja capturar o
   facturar donde no toca; uno vacío deja al admin sin poder trabajar. */

const LISTA = [
  { id: 1, name: 'Demo Company C',  type: 'hospital' },
  { id: 2, name: 'Demo Company A',  type: 'comedor' },
  { id: 3, name: 'Tiendita',  type: 'retail' },
  { id: 4, name: 'Demo Company B',     type: 'comedor' },
]

describe('porTipo', () => {
  it.each([
    ['hospital', ['Demo Company C']],
    ['retail',   ['Tiendita']],
    ['comedor',  ['Demo Company A', 'Demo Company B']],
  ])('acota a las unidades %s', (tipo, esperado) => {
    expect(porTipo(LISTA, tipo).map(c => c.name)).toEqual(esperado)
  })

  it.each([[undefined], [null], ['']])('sin tipo (%s) devuelve todas', (v) => {
    expect(porTipo(LISTA, v)).toHaveLength(4)
  })

  /* 🚨 `type` es un CONJUNTO. Con igualdad exacta, una unidad 'comedor,hospital'
     desaparecía de los selectores de las DOS pantallas. */
  describe('una unidad dual', () => {
    const DEMO_E = { id: 5, name: 'Demo Company E', type: 'comedor,hospital' }
    const CON_DUAL = [...LISTA, DEMO_E]

    it('entra al filtrar por hospital', () => {
      expect(porTipo(CON_DUAL, 'hospital').map(c => c.name)).toEqual(['Demo Company C', 'Demo Company E'])
    })

    it('entra al filtrar por comedor', () => {
      expect(porTipo(CON_DUAL, 'comedor').map(c => c.name)).toEqual(['Demo Company A', 'Demo Company B', 'Demo Company E'])
    })

    it('no entra al filtrar por retail', () => {
      expect(porTipo(CON_DUAL, 'retail').map(c => c.name)).toEqual(['Tiendita'])
    })

    it('el orden en que se guardó el texto no importa', () => {
      expect(porTipo([{ id: 6, name: 'X', type: 'hospital,comedor' }], 'comedor')).toHaveLength(1)
    })
  })

  it('un tipo sin unidades da lista vacía, no todas', () => {
    expect(porTipo(LISTA, 'inexistente')).toEqual([])
  })

  /* `clients.type` es NOT NULL DEFAULT 'comedor', pero una fila anterior a la
     columna se lee como comedor igual que en el servidor — no se pierde. */
  it.each([[null], [undefined], ['']])('una unidad con type %s cuenta como comedor', (v) => {
    const l = [{ id: 9, name: 'Vieja', type: v }]
    expect(porTipo(l, 'comedor')).toHaveLength(1)
    expect(porTipo(l, 'retail')).toHaveLength(0)
  })

  /* La respuesta puede no haber llegado, o venir rota: el selector tiene que
     dibujarse vacío en vez de tumbar la pantalla entera. */
  it.each([[null], [undefined], [{}], ['no es lista']])('una respuesta inválida (%s) no truena', (v) => {
    expect(() => porTipo(v, 'retail')).not.toThrow()
    expect(porTipo(v, 'retail')).toEqual([])
  })

  it('no muta la lista original', () => {
    const copia = [...LISTA]
    porTipo(LISTA, 'retail')
    expect(LISTA).toEqual(copia)
  })
})
