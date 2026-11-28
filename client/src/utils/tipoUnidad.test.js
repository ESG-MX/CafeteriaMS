import { describe, it, expect } from 'vitest'
import { MODULOS, M } from '../context/modulos'
import {
  INSIGNIAS, insigniasDe, iconosDe, etiquetaDeTipo, alternarModulo, MODULOS_CON_CASILLA,
} from './tipoUnidad'

/* ─────────────────────────────────────────────────────────────────────────
   CÓMO SE MUESTRA Y SE EDITA EL TIPO DE UNA UNIDAD.

   Antes cada pantalla decidía con `type === 'hospital' ? '🏥' : '🍽️'`. Con una
   unidad que es comedor Y hospital esa pregunta no tiene respuesta única: se
   dibujaba como hospital a secas y el comedor desaparecía de la vista.
───────────────────────────────────────────────────────────────────────── */

describe('integridad', () => {
  it('todo módulo tiene su insignia (icono, etiqueta y color)', () => {
    for (const m of MODULOS) {
      expect(INSIGNIAS[m], `módulo "${m}" sin insignia`).toBeTruthy()
      expect(INSIGNIAS[m].icono, m).toBeTruthy()
      expect(INSIGNIAS[m].etiqueta, m).toBeTruthy()
      expect(INSIGNIAS[m].clase, m).toBeTruthy()
    }
  })

  it('no hay insignias de módulos que no existen', () => {
    for (const m of Object.keys(INSIGNIAS)) expect(MODULOS).toContain(m)
  })

  it('retail no lleva casilla: es una opción única', () => {
    expect(MODULOS_CON_CASILLA).toEqual(['comedor', 'hospital'])
  })
})

describe('cómo se pinta', () => {
  it.each([
    ['comedor',          ['comedor']],
    ['hospital',         ['hospital']],
    ['retail',           ['retail']],
    ['comedor,hospital', ['comedor', 'hospital']],
    ['hospital,comedor', ['comedor', 'hospital']],
  ])('insigniasDe(%j)', (tipo, esperado) => {
    expect(insigniasDe(tipo).map(i => i.modulo)).toEqual(esperado)
  })

  // Una fila anterior a la columna, o con basura, se lee como comedor: el
  // listado nunca queda con la celda vacía.
  it.each([[null], [undefined], [''], ['clinica']])('un tipo ausente o ilegible (%j) se lee como comedor', (v) => {
    expect(insigniasDe(v).map(i => i.modulo)).toEqual(['comedor'])
  })

  it('una unidad dual muestra LAS DOS insignias', () => {
    expect(iconosDe('comedor,hospital')).toBe('🍽️🏥')
    expect(etiquetaDeTipo('comedor,hospital')).toBe('Comedor + Hospital')
  })

  it('las de un solo módulo se ven como siempre', () => {
    expect(iconosDe('hospital')).toBe('🏥')
    expect(etiquetaDeTipo('retail')).toBe('Retail')
  })
})

/* El modal edita el tipo con dos casillas (comedor, hospital) y un botón único
   para retail. Cada clic produce el texto canónico que se guarda. */
describe('alternarModulo: lo que guarda el modal', () => {
  it('marcar hospital sobre una unidad de comedor la vuelve dual', () => {
    expect(alternarModulo('comedor', M.HOSPITAL, true)).toBe('comedor,hospital')
  })

  it('marcar comedor sobre una de hospital también', () => {
    expect(alternarModulo('hospital', M.COMEDOR, true)).toBe('comedor,hospital')
  })

  it('el texto sale ordenado sin importar en qué orden se marcó', () => {
    const a = alternarModulo(alternarModulo('hospital', M.COMEDOR, true), M.HOSPITAL, true)
    expect(a).toBe('comedor,hospital')
  })

  it('desmarcar un módulo de una unidad dual deja el otro', () => {
    expect(alternarModulo('comedor,hospital', M.HOSPITAL, false)).toBe('comedor')
    expect(alternarModulo('comedor,hospital', M.COMEDOR, false)).toBe('hospital')
  })

  // Una unidad sin módulos no existe: el último no se puede desmarcar.
  it.each([['comedor', M.COMEDOR], ['hospital', M.HOSPITAL]])(
    'no se puede desmarcar el único módulo (%s)', (tipo, modulo) => {
      expect(alternarModulo(tipo, modulo, false)).toBe(tipo)
    })

  it('marcar un módulo ya marcado no cambia nada', () => {
    expect(alternarModulo('comedor,hospital', M.HOSPITAL, true)).toBe('comedor,hospital')
  })

  /* 🚨 Retail va solo: Pick & Go filtra clients.type='retail' con igualdad. */
  describe('retail es exclusivo', () => {
    it('elegir retail borra lo demás', () => {
      expect(alternarModulo('comedor,hospital', M.RETAIL, true)).toBe('retail')
      expect(alternarModulo('hospital', M.RETAIL, true)).toBe('retail')
    })

    it('marcar comedor u hospital sobre una unidad retail la deja SIN retail', () => {
      expect(alternarModulo('retail', M.HOSPITAL, true)).toBe('hospital')
      expect(alternarModulo('retail', M.COMEDOR, true)).toBe('comedor')
    })

    it('desmarcar un módulo en una unidad retail no hace nada', () => {
      expect(alternarModulo('retail', M.HOSPITAL, false)).toBe('retail')
    })

    it('nunca produce una combinación con retail', () => {
      for (const t of ['comedor', 'hospital', 'comedor,hospital', 'retail'])
        for (const m of MODULOS)
          for (const activo of [true, false]) {
            const r = alternarModulo(t, m, activo)
            expect(r === 'retail' || !r.includes('retail'), `${t} + ${m}=${activo} → ${r}`).toBe(true)
          }
    })
  })

  it('un tipo de partida ausente parte de comedor', () => {
    expect(alternarModulo(undefined, M.HOSPITAL, true)).toBe('comedor,hospital')
    expect(alternarModulo('', M.COMEDOR, false)).toBe('comedor')
  })

  // Lo que sale siempre es algo que el servidor acepta.
  it('el resultado siempre es un valor válido', () => {
    for (const t of ['comedor', 'hospital', 'comedor,hospital', 'retail', null])
      for (const m of MODULOS)
        for (const activo of [true, false])
          expect(['comedor', 'hospital', 'comedor,hospital', 'retail'])
            .toContain(alternarModulo(t, m, activo))
  })
})
