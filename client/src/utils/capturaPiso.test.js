import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import {
  MAX_PISO, MAX_COMENTARIO, MAX_CANTIDAD, MAX_LINEAS, PISO_VALIDO, REGISTRO_VACIO,
  limpiarPiso, normalizarPiso, pisoError, agregarLineas, quitarLinea, cambiarComentario,
  validarRegistro, armarPayload, agruparPorPiso, alternarLlave, ordenarComandas, puedeAgregar,
  calcularAlto, ALTO_MINIMO_REJILLA, MARGEN_INFERIOR_REJILLA,
} from './capturaPiso'

/* ─────────────────────────────────────────────────────────────────────────
   CAPTURA POR PISO — la lógica del formulario.

   vitest corre en `node` y no monta React, así que todo lo que decide algo vive
   aquí y el componente solo pinta. Lo que protegen estas pruebas:
   · cada línea es UNA charola con SU comentario (la cantidad expande, no suma);
   · los topes (30 por vez, 60 por registro, 200 por comentario, 50 el piso);
   · que el cliente y el servidor pidan LO MISMO (cableado);
   · que el panel de hoy agrupe por piso y Cocina junte las charolas del piso.
───────────────────────────────────────────────────────────────────────── */

const BLANDA = { id: 7, name: 'Dieta blanda' }
const HIPO   = { id: 9, name: 'Dieta hiposódica' }

describe('cableado con el servidor', () => {
  const require = createRequire(import.meta.url)
  const srv = require('../../../server/services/comandas.service.js')

  it('los topes son los mismos', () => {
    expect(MAX_LINEAS).toBe(srv.MAX_LINEAS_PISO)
    expect(MAX_COMENTARIO).toBe(srv.MAX_COMENTARIO)
  })

  it('la regla del piso es la misma expresión regular', () => {
    expect(PISO_VALIDO.source).toBe(srv.PISO_VALIDO.source)
    expect(PISO_VALIDO.flags).toBe(srv.PISO_VALIDO.flags)
  })
})

describe('el piso', () => {
  it.each([['5'], ['PB'], ['Cuarto Piso - Traumatología'], ['Pediatría, ala B/2'], ['3.er piso']])(
    'acepta %j', (p) => expect(pisoError(p)).toBeNull())

  it.each([[''], ['   '], [null], [undefined], ['piso#5'], ['<b>5</b>'], ['...'], ['- - -'],
           ['a'.repeat(MAX_PISO + 1)]])(
    'rechaza %j', (p) => expect(pisoError(p)).toEqual(expect.any(String)))

  it('limpiarPiso deja teclear solo lo permitido y corta en 50', () => {
    expect(limpiarPiso('Piso <5> #A&B')).toBe('Piso 5 AB')
    expect(limpiarPiso('Traumatología / ala B, 3.º')).toBe('Traumatología / ala B, 3.º')
    expect(limpiarPiso('a'.repeat(80))).toHaveLength(MAX_PISO)
    expect(limpiarPiso(null)).toBe('')
  })

  it('normalizarPiso recorta y colapsa espacios (igual que el servidor)', () => {
    expect(normalizarPiso('  Cuarto   Piso ')).toBe('Cuarto Piso')
  })
})

describe('agregar dietas', () => {
  it('una cantidad crea esa cantidad de líneas INDEPENDIENTES', () => {
    const { lines } = agregarLineas([], BLANDA, 3)
    expect(lines).toHaveLength(3)
    expect(lines.every(l => l.diet_id === 7 && l.diet_name === 'Dieta blanda' && l.comments === '')).toBe(true)
    expect(new Set(lines.map(l => l.id)).size).toBe(3)   // cada una con su id
  })

  it('se agregan al final, sin tocar las anteriores', () => {
    const a = agregarLineas([], BLANDA, 2).lines
    const b = agregarLineas(a, HIPO, 1).lines
    expect(b.map(l => l.diet_id)).toEqual([7, 7, 9])
    expect(b.slice(0, 2)).toEqual(a)
  })

  it('sin dieta, o con cantidad inválida, no agrega nada', () => {
    for (const [d, n] of [[null, 1], [undefined, 1], [BLANDA, 0], [BLANDA, -1], [BLANDA, 1.5], [BLANDA, 'abc'], [BLANDA, '']]) {
      const r = agregarLineas([], d, n)
      expect(r.error, `${d?.name} × ${n}`).toEqual(expect.any(String))
      expect(r.lines).toBeUndefined()
    }
  })

  it(`el tope por vez es ${MAX_CANTIDAD}`, () => {
    expect(agregarLineas([], BLANDA, MAX_CANTIDAD).lines).toHaveLength(MAX_CANTIDAD)
    expect(agregarLineas([], BLANDA, MAX_CANTIDAD + 1).error).toMatch(/30/)
  })

  it(`el tope por registro es ${MAX_LINEAS}, y no agrega a medias`, () => {
    const casi = agregarLineas(agregarLineas([], BLANDA, 30).lines, BLANDA, 29).lines   // 59
    expect(casi).toHaveLength(59)
    const r = agregarLineas(casi, BLANDA, 2)
    expect(r.error).toMatch(/Solo caben 1/)
    expect(r.lines).toBeUndefined()                         // no entró ninguna
    expect(agregarLineas(casi, BLANDA, 1).lines).toHaveLength(MAX_LINEAS)
    expect(agregarLineas(agregarLineas(casi, BLANDA, 1).lines, BLANDA, 1).error).toMatch(/máximo de 60/)
  })

  it('el campo cantidad puede llegar como texto', () => {
    expect(agregarLineas([], BLANDA, '4').lines).toHaveLength(4)
  })
})

describe('alto de la rejilla (llenar la pantalla sin scroll de página)', () => {
  it('es lo que queda de la ventana desde donde empieza la rejilla, menos el margen', () => {
    expect(calcularAlto(900, 200)).toBe(900 - 200 - MARGEN_INFERIOR_REJILLA)
    expect(calcularAlto(1080, 156)).toBe(1080 - 156 - MARGEN_INFERIOR_REJILLA)
  })

  it('más arriba empieza, más alto es (y al revés)', () => {
    expect(calcularAlto(900, 150)).toBeGreaterThan(calcularAlto(900, 300))
  })

  it('nunca baja del mínimo: una ventana baja desplaza la página, no aplasta las tarjetas', () => {
    expect(calcularAlto(600, 300)).toBe(ALTO_MINIMO_REJILLA)
    expect(calcularAlto(100, 500)).toBe(ALTO_MINIMO_REJILLA)
  })

  it('es un entero (un alto fraccionario deja una línea de 1 px que desplaza la página)', () => {
    expect(Number.isInteger(calcularAlto(937.4, 201.6))).toBe(true)
  })
})

describe('cuándo se habilita «Agregar»', () => {
  it('con piso válido y dieta elegida', () => {
    expect(puedeAgregar('5', '7')).toBe(true)
    expect(puedeAgregar('Cuarto Piso - Traumatología', 7)).toBe(true)
  })

  it('sin piso no', () => {
    expect(puedeAgregar('', '7')).toBe(false)
    expect(puedeAgregar('   ', '7')).toBe(false)
    expect(puedeAgregar(undefined, '7')).toBe(false)
  })

  it('con un piso inválido no', () => {
    expect(puedeAgregar('...', '7')).toBe(false)
    expect(puedeAgregar('<5>', '7')).toBe(false)
  })

  it('sin dieta no', () => {
    expect(puedeAgregar('5', '')).toBe(false)
    expect(puedeAgregar('5', null)).toBe(false)
    expect(puedeAgregar('5', undefined)).toBe(false)
  })

  it('la dieta con id 0 como texto cuenta como elegida (solo el vacío no)', () => {
    expect(puedeAgregar('5', '0')).toBe(true)
  })
})

describe('quitar y comentar', () => {
  const base = () => agregarLineas([], BLANDA, 3).lines

  it('quitar saca SOLO esa línea', () => {
    const l = base()
    const r = quitarLinea(l, l[1].id)
    expect(r.map(x => x.id)).toEqual([l[0].id, l[2].id])
  })

  it('el comentario es de SU línea', () => {
    const l = base()
    const r = cambiarComentario(l, l[1].id, 'doble de agua')
    expect(r.map(x => x.comments)).toEqual(['', 'doble de agua', ''])
  })

  it('el comentario no pasa de 200: se corta al teclear', () => {
    const l = base()
    expect(cambiarComentario(l, l[0].id, 'x'.repeat(500))[0].comments).toHaveLength(MAX_COMENTARIO)
  })

  it('quitar una línea no mueve el comentario de las demás', () => {
    let l = base()
    l = cambiarComentario(l, l[2].id, 'sin sal')
    l = quitarLinea(l, l[0].id)
    expect(l.map(x => x.comments)).toEqual(['', 'sin sal'])
  })
})

describe('validar el registro', () => {
  const con = (floor, lines) => ({ floor, lines })
  const una = () => agregarLineas([], BLANDA, 1).lines

  it('completo → null', () => expect(validarRegistro(con('5', una()))).toBeNull())
  it('sin piso → error', () => expect(validarRegistro(con('', una()))).toMatch(/piso/i))
  it('piso inválido → error', () => expect(validarRegistro(con('<5>', una()))).toMatch(/Piso inválido/))
  it('sin dietas → error', () => expect(validarRegistro(con('5', []))).toMatch(/al menos una/))
  it('un comentario pasado de 200 → error nombrando la línea', () => {
    const l = agregarLineas([], BLANDA, 2).lines
    l[1].comments = 'x'.repeat(MAX_COMENTARIO + 1)
    expect(validarRegistro(con('5', l))).toMatch(/Línea 2/)
  })
  it('más de 60 líneas → error', () => {
    const l = Array.from({ length: MAX_LINEAS + 1 }, (_, i) => ({ id: i, diet_id: 7, comments: '' }))
    expect(validarRegistro(con('5', l))).toMatch(/Máximo 60/)
  })
  it('el registro vacío no es válido', () => expect(validarRegistro(REGISTRO_VACIO)).not.toBeNull())
})

describe('lo que se manda al servidor', () => {
  it('piso normalizado y líneas con solo diet_id y comentario', () => {
    let l = agregarLineas([], BLANDA, 2).lines
    l = cambiarComentario(l, l[1].id, '  doble de agua  ')
    expect(armarPayload({ floor: '  Piso   5 ', lines: l }, { client_id: 3 })).toEqual({
      client_id: 3, floor: 'Piso 5',
      lines: [{ diet_id: 7, comments: '' }, { diet_id: 7, comments: 'doble de agua' }],
    })
  })

  it('con auto_meal NO se mandan servicio ni fecha; sin él, sí', () => {
    const reg = { floor: '5', lines: agregarLineas([], BLANDA, 1).lines }
    expect(Object.keys(armarPayload(reg, { client_id: 1 })).sort()).toEqual(['client_id', 'floor', 'lines'])
    expect(armarPayload(reg, { client_id: 1, meal: 'comida', service_date: '2026-10-13' }))
      .toMatchObject({ meal: 'comida', service_date: '2026-10-13' })
  })

  it('no filtra ids de pantalla ni nombres de dieta al servidor', () => {
    const reg = { floor: '5', lines: agregarLineas([], BLANDA, 1).lines }
    const l = armarPayload(reg).lines[0]
    expect(Object.keys(l).sort()).toEqual(['comments', 'diet_id'])
  })
})

describe('panel "Comandas de hoy": agrupar por piso', () => {
  const c = (id, bed, meal = 'comida', extra = {}) => ({ id, bed_number: bed, meal, diet_name: 'X', ...extra })

  it('las charolas del mismo piso y turno van en UNA tarjeta', () => {
    const g = agruparPorPiso([c(3, '5'), c(2, '5'), c(1, '7')])
    expect(g).toHaveLength(2)
    expect(g[0]).toMatchObject({ tipo: 'piso', piso: '5', meal: 'comida' })
    expect(g[0].comandas.map(x => x.id)).toEqual([2, 3])     // dentro del grupo, por id
    expect(g[1].comandas).toHaveLength(1)
  })

  it('el mismo piso en otro turno es OTRA tarjeta', () => {
    expect(agruparPorPiso([c(1, '5', 'comida'), c(2, '5', 'cena')])).toHaveLength(2)
  })

  it('"Piso 5" y "piso  5" son el mismo piso', () => {
    expect(agruparPorPiso([c(1, 'Piso 5'), c(2, ' piso  5 ')])).toHaveLength(1)
  })

  it('🚨 lo que NO es de piso queda como fila individual (Demo Company C no se agrupa)', () => {
    const g = agruparPorPiso([c(1, null, 'comida', { patient_name: 'Ana' }), c(2, '5'), c(3, null, 'colacion_matutina', { bulk_qty: 8 })])
    expect(g.map(x => x.tipo)).toEqual(['fila', 'piso', 'fila'])
  })

  it('un paciente con cama no se vuelve piso', () => {
    expect(agruparPorPiso([c(1, '12A', 'comida', { patient_name: 'Ana' })])[0].tipo).toBe('fila')
  })

  it('sin comandas devuelve una lista vacía', () => {
    expect(agruparPorPiso([])).toEqual([])
    expect(agruparPorPiso(undefined)).toEqual([])
  })

  // La llave identifica al grupo para contraerlo: distinta por turno y por piso,
  // igual aunque el piso llegue escrito distinto.
  it('cada grupo trae una llave estable', () => {
    const g = agruparPorPiso([c(1, 'Piso 5', 'comida'), c(2, '7'), c(3, 'PISO  5', 'comida')])
    // el tercero entró al grupo del primero: solo hay dos llaves
    expect(g.map(x => x.llave)).toEqual(['comida|piso 5', 'comida|7'])
  })
})

describe('contraer y desplegar pisos', () => {
  it('alternar contrae lo desplegado y despliega lo contraído', () => {
    const a = alternarLlave(new Set(), 'comida|5')
    expect(a.has('comida|5')).toBe(true)
    expect(alternarLlave(a, 'comida|5').has('comida|5')).toBe(false)
  })

  it('no modifica el conjunto original y no toca los demás', () => {
    const base = new Set(['comida|3'])
    const n = alternarLlave(base, 'comida|5')
    expect([...base]).toEqual(['comida|3'])
    expect([...n].sort()).toEqual(['comida|3', 'comida|5'])
  })

  it('un piso nuevo nace desplegado (solo se guarda lo contraído)', () => {
    const contraidos = new Set(['comida|3'])
    expect(contraidos.has('cena|9')).toBe(false)
  })
})

describe('Cocina: las charolas de un piso juntas', () => {
  const c = (id, bed, meal = 'comida', extra = {}) => ({ id, bed_number: bed, meal, ...extra })

  it('agrupa por turno y piso, con los números como números', () => {
    const r = ordenarComandas([c(1, '10'), c(2, '2'), c(3, '10'), c(4, '2', 'desayuno'), c(5, 'PB')])
    expect(r.map(x => x.id)).toEqual([4, 2, 1, 3, 5])   // desayuno 2 · comida 2 · comida 10, 10 · comida PB
  })

  it('dentro de un piso, por orden de captura', () => {
    expect(ordenarComandas([c(9, '5'), c(3, '5'), c(6, '5')]).map(x => x.id)).toEqual([3, 6, 9])
  })

  it('🚨 sin comandas de piso NO se toca el orden (Demo Company C)', () => {
    const filas = [c(3, null, 'comida', { patient_name: 'Ana' }), c(1, null, 'comida', { patient_name: 'Luis' })]
    expect(ordenarComandas(filas)).toBe(filas)             // la misma lista, sin reordenar
  })

  it('con piso y otras filas, las de piso van primero y no se pierde ninguna', () => {
    const r = ordenarComandas([c(1, null, 'colacion_matutina', { bulk_qty: 5 }), c(2, '5'), c(3, '3')])
    expect(r.map(x => x.id)).toEqual([3, 2, 1])
  })

  it('no modifica la lista original', () => {
    const orig = [c(2, '9'), c(1, '1')]
    ordenarComandas(orig)
    expect(orig.map(x => x.id)).toEqual([2, 1])
  })
})
