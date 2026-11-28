import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   Reglas PURAS de los vales: folio, firma y cantidades de foráneos.
   Sin dobles: no tocan la base. docs/BACKLOG.md → U20.
───────────────────────────────────────────────────────────────────────── */
const require = createRequire(import.meta.url)
const V = require('./vales.js')

describe('formatearFolio', () => {
  it('<code>-V00001: el código de la unidad y cinco dígitos', () => {
    expect(V.formatearFolio({ id: 19, code: 'DEMOE31' }, 1)).toBe('DEMOE31-V00001')
    expect(V.formatearFolio({ id: 19, code: 'DEMOE31' }, 42)).toBe('DEMOE31-V00042')
    expect(V.formatearFolio({ id: 19, code: 'DEMOE31' }, 12345)).toBe('DEMOE31-V12345')
  })

  it('pasado de cinco dígitos NO se corta: el número crece', () => {
    expect(V.formatearFolio({ id: 1, code: 'X' }, 123456)).toBe('X-V123456')
  })

  it('🚨 una unidad SIN código usa su id, para no bloquear el registro', () => {
    expect(V.formatearFolio({ id: 132, code: null }, 1)).toBe('U132-V00001')
    expect(V.formatearFolio({ id: 132, code: undefined }, 7)).toBe('U132-V00007')
    expect(V.formatearFolio({ id: 132, code: '' }, 7)).toBe('U132-V00007')
    expect(V.formatearFolio({ id: 132, code: '   ' }, 7)).toBe('U132-V00007')
  })

  it('espacios alrededor del código no entran al folio', () => {
    expect(V.formatearFolio({ id: 1, code: '  DEMOE31 ' }, 3)).toBe('DEMOE31-V00003')
  })
})

describe('errorDeFirma', () => {
  it('una imagen dentro del tope es válida', () => {
    expect(V.errorDeFirma('data:image/png;base64,AAAA')).toBeNull()
    expect(V.errorDeFirma('data:image/png;base64,' + 'A'.repeat(1000))).toBeNull()
  })

  it('vacía o ausente: falta la firma', () => {
    for (const f of ['', undefined, null]) expect(V.errorDeFirma(f)).toMatch(/Falta la firma/)
  })

  it('texto cualquiera que no es una imagen no vale', () => {
    expect(V.errorDeFirma('texto')).toMatch(/no es válida/)
    expect(V.errorDeFirma('data:text/html;base64,AAAA')).toMatch(/no es válida/)
  })

  it('el tope es exacto: MAX_FIRMA pasa, uno más no', () => {
    const base = 'data:image/png;base64,'
    expect(V.errorDeFirma(base + 'A'.repeat(V.MAX_FIRMA - base.length))).toBeNull()
    expect(V.errorDeFirma(base + 'A'.repeat(V.MAX_FIRMA - base.length + 1))).toMatch(/demasiado grande/)
  })

  it('el tope es el MISMO que el de Recepción de charolas', () => {
    const entregas = readFileSync(new URL('../services/entregas.service.js', import.meta.url), 'utf8')
    expect(entregas).toContain('MAX_FIRMA = 400_000')
    expect(V.MAX_FIRMA).toBe(400_000)
  })
})

describe('sumarForaneos', () => {
  const MEALS = ['desayuno', 'comida', 'cena']

  it('suma las líneas de una misma comida y respeta el orden de comidas', () => {
    expect(V.sumarForaneos([
      { meal: 'cena', qty: 3 }, { meal: 'desayuno', qty: 3 }, { meal: 'comida', qty: 2 }, { meal: 'cena', qty: '2' },
    ], MEALS)).toEqual([
      { meal: 'desayuno', qty: 3 }, { meal: 'comida', qty: 2 }, { meal: 'cena', qty: 5 },
    ])
  })

  it('solo devuelve las comidas que tienen algo', () => {
    expect(V.sumarForaneos([{ meal: 'comida', qty: 4 }], MEALS)).toEqual([{ meal: 'comida', qty: 4 }])
  })

  it('la cantidad tiene que ser un entero de 1 en adelante', () => {
    for (const qty of [0, -1, 1.5, 'abc', '', null, undefined, NaN])
      expect(() => V.sumarForaneos([{ meal: 'comida', qty }], MEALS)).toThrow(/Línea 1: la cantidad/)
  })

  it('una comida que no existe (o una colación) se rechaza con el número de línea', () => {
    expect(() => V.sumarForaneos([{ meal: 'comida', qty: 1 }, { meal: 'merienda', qty: 1 }], MEALS))
      .toThrow(/Línea 2: servicio no válido/)
    expect(() => V.sumarForaneos([{ meal: 'colacion_matutina', qty: 1 }], MEALS)).toThrow(/servicio no válido/)
  })

  it('🚨 el tope es POR COMIDA y cuenta lo sumado: 500 pasa, 501 no', () => {
    expect(V.MAX_FORANEOS_POR_COMIDA).toBe(500)
    expect(V.sumarForaneos([{ meal: 'comida', qty: 500 }], MEALS)).toEqual([{ meal: 'comida', qty: 500 }])
    expect(() => V.sumarForaneos([{ meal: 'comida', qty: 501 }], MEALS)).toThrow(V.MSG_LIMITE)
    expect(() => V.sumarForaneos([{ meal: 'comida', qty: 300 }, { meal: 'comida', qty: 201 }], MEALS)).toThrow(V.MSG_LIMITE)
    // comidas distintas no se suman entre sí
    expect(V.sumarForaneos([{ meal: 'comida', qty: 500 }, { meal: 'cena', qty: 500 }], MEALS)).toHaveLength(2)
  })
})

describe('constantes', () => {
  it('lo acordado: 150 dietas por vale y la leyenda del límite', () => {
    expect(V.MAX_LINEAS_VALE).toBe(150)
    expect(V.MSG_LIMITE).toBe('Límite superado para esta operación')
    expect(V.FOLIO_DIGITOS).toBe(5)
  })

  it('los foráneos cobran el servicio de su comida, por nombre', () => {
    expect(V.SERVICIO_POR_COMIDA).toEqual({ desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena' })
  })
})
