import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import * as cliente from '../../client/src/context/modulos.js'
import { F } from '../../client/src/context/permissions.js'

/* ─────────────────────────────────────────────────────────────────────────
   MÓDULOS DE LA UNIDAD

   `clients.type` deja de ser UN tipo y pasa a ser un CONJUNTO de módulos
   (comedor, hospital, comedor+hospital, retail). Los datos viven en
   shared/modulos.json y los leen los dos lados. Estas pruebas verifican:

   1. INTEGRIDAD del JSON — un JSON no lo revisa el compilador, y una pantalla
      que no pertenece a ningún módulo no la ve nadie SIN que nada truene.
   2. LECTURA y ESCRITURA del texto canónico.
   3. CABLEADO — que cliente y servidor den las mismas respuestas.
   (Que canSee() reproduce lo de antes en las unidades de UN solo módulo lo
   fija client/src/context/permissions.dual.test.js, contra una referencia
   congelada. Aquí quedó solo lo que es del JSON y de sus helpers.)
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const servidor = require('./modulos.js')
const datos = require('../../shared/modulos.json')
const permisos = require('../../shared/permissions.json')

const CATALOGO = new Set(Object.values(permisos.features))
const ROLES = Object.keys(permisos.roles)
const leer = (ruta) => readFileSync(new URL(ruta, import.meta.url), 'utf8')

const sinRepetidos = (lista) => new Set(lista).size === lista.length

describe('integridad de shared/modulos.json', () => {
  it('todo lo que el archivo nombra existe en el catálogo de permissions.json', () => {
    const nombradas = [
      ...datos.transversales, ...datos.sin_modulo, ...Object.keys(datos.requiere),
      ...Object.values(datos.modulos).flatMap(m => m.features),
      ...Object.values(datos.ve_ademas).flatMap(r => Object.values(r).flat()),
    ]
    for (const f of nombradas)
      expect(CATALOGO.has(f), `pantalla inexistente en el catálogo: "${f}"`).toBe(true)
  })

  it('ninguna lista repite una pantalla', () => {
    expect(sinRepetidos(datos.transversales), 'transversales').toBe(true)
    for (const [m, d] of Object.entries(datos.modulos))
      expect(sinRepetidos(d.features), `módulo "${m}"`).toBe(true)
  })

  it('toda pantalla del catálogo tiene hogar: un módulo, transversal o sin_modulo', () => {
    const conHogar = new Set([
      ...datos.transversales, ...datos.sin_modulo,
      ...Object.values(datos.modulos).flatMap(m => m.features),
    ])
    for (const f of CATALOGO)
      expect(conHogar.has(f), `"${f}" no pertenece a ningún módulo: no la vería nadie`).toBe(true)
  })

  it('una pantalla transversal no se repite dentro de un módulo', () => {
    const enModulos = new Set(Object.values(datos.modulos).flatMap(m => m.features))
    for (const f of datos.transversales)
      expect(enModulos.has(f), `"${f}" es transversal y además está en un módulo`).toBe(false)
  })

  // menus vive en Pick & Go: catalogado para que la ruta no dispare "feature desconocido".
  it('lo que está en sin_modulo no lo ofrece ningún módulo ni lo tiene ningún rol', () => {
    const enModulos = new Set(Object.values(datos.modulos).flatMap(m => m.features))
    for (const f of datos.sin_modulo) {
      expect(enModulos.has(f), `"${f}"`).toBe(false)
      for (const rol of ROLES) expect(permisos.roles[rol].features, `rol ${rol}`).not.toContain(f)
    }
  })

  it('cada módulo trae su nota — el POR QUÉ viaja con el dato', () => {
    for (const [m, d] of Object.entries(datos.modulos))
      expect(d.nota?.length, `módulo "${m}" sin nota`).toBeGreaterThan(20)
  })

  it('los módulos exclusivos existen', () => {
    for (const m of datos.exclusivos) expect(Object.keys(datos.modulos)).toContain(m)
  })

  /* retail va solo porque Pick & Go filtra clients.type='retail' con IGUALDAD:
     'comedor,retail' dejaría a esa unidad fuera de su catálogo en silencio. */
  it('retail es exclusivo', () => {
    expect(datos.exclusivos).toContain('retail')
  })

  it('`requiere` apunta a pantallas de un módulo y a banderas que viajan en el token', () => {
    const enModulos = new Set(Object.values(datos.modulos).flatMap(m => m.features))
    const auth = leer('../services/auth.service.js')
    for (const [feature, bandera] of Object.entries(datos.requiere)) {
      expect(enModulos.has(feature), `"${feature}" debe ser de un módulo, no transversal`).toBe(true)
      expect(auth.includes(bandera), `la bandera "${bandera}" no va en el JWT: siempre daría false`).toBe(true)
    }
  })

  it('`ve_ademas` solo nombra roles, módulos y pantallas que existen y que el rol ya tiene', () => {
    for (const [rol, porModulo] of Object.entries(datos.ve_ademas)) {
      expect(ROLES, `rol "${rol}"`).toContain(rol)
      for (const [modulo, pantallas] of Object.entries(porModulo)) {
        expect(Object.keys(datos.modulos), `módulo "${modulo}"`).toContain(modulo)
        for (const f of pantallas)
          expect(permisos.roles[rol].features, `"${rol}" no tiene "${f}": la entrada sería letra muerta`).toContain(f)
      }
    }
  })

  /* clients.type es NVARCHAR(20). Una combinación que no quepa se TRUNCARÍA al
     guardar y la unidad quedaría con un tipo que no existe. */
  it('el texto canónico más largo cabe en clients.type', () => {
    const ancho = Number(/'type',\s*"NVARCHAR\((\d+)\)/.exec(leer('../db.js'))?.[1])
    expect(ancho, 'no se encontró la declaración de clients.type en db.js').toBeGreaterThan(0)
    const combinables = servidor.MODULOS.filter(m => !servidor.EXCLUSIVOS.includes(m))
    const mayor = servidor.normalizarTipo(combinables)
    expect(mayor.length).toBeLessThanOrEqual(ancho)
    for (const m of servidor.EXCLUSIVOS) expect(m.length).toBeLessThanOrEqual(ancho)
  })
})

/* Cada caso corre por los DOS lados. */
const LECTURA = [
  // [entrada, esperado de modulosDe]
  ['comedor', ['comedor']],
  ['hospital', ['hospital']],
  ['retail', ['retail']],
  ['comedor,hospital', ['comedor', 'hospital']],
  ['hospital,comedor', ['comedor', 'hospital']],        // el orden en que se tecleó no importa
  [' Hospital , COMEDOR ', ['comedor', 'hospital']],    // espacios y mayúsculas
  ['hospital,hospital', ['hospital']],                  // repetidos
  ['hospital,inventado', ['hospital']],                 // lo desconocido se ignora al LEER
  ['inventado', []],
  ['', []],
  [null, []],                                           // sin valor = "no se sabe", NO comedor
  [undefined, []],
  [['hospital', 'comedor'], ['comedor', 'hospital']],   // también acepta arreglo
]

const ESCRITURA = [
  // [entrada, esperado de normalizarTipo]
  ['comedor', 'comedor'],
  ['hospital', 'hospital'],
  ['retail', 'retail'],
  ['comedor,hospital', 'comedor,hospital'],
  ['hospital,comedor', 'comedor,hospital'],             // siempre el mismo texto, sea cual sea el orden
  [' Hospital , COMEDOR ', 'comedor,hospital'],
  ['hospital,hospital', 'hospital'],
  [['hospital', 'comedor'], 'comedor,hospital'],
  ['retail,hospital', null],                            // retail va solo
  ['comedor,retail', null],
  ['hospital,inventado', null],                         // al ESCRIBIR no se tolera nada desconocido
  ['inventado', null],
  ['', null],
  [[], null],
  [null, null],
  [undefined, null],
]

describe.each([['servidor', servidor], ['cliente', cliente]])('lectura y escritura (%s)', (_, lado) => {
  it.each(LECTURA)('modulosDe(%j) → %j', (entrada, esperado) => {
    expect(lado.modulosDe(entrada)).toEqual(esperado)
  })

  it.each(ESCRITURA)('normalizarTipo(%j) → %j', (entrada, esperado) => {
    expect(lado.normalizarTipo(entrada)).toBe(esperado)
  })

  it('tiene() responde por módulo', () => {
    expect(lado.tiene('comedor,hospital', lado.M.HOSPITAL)).toBe(true)
    expect(lado.tiene('comedor,hospital', lado.M.COMEDOR)).toBe(true)
    expect(lado.tiene('hospital', lado.M.COMEDOR)).toBe(false)
    expect(lado.tiene('retail', lado.M.HOSPITAL)).toBe(false)
    expect(lado.tiene(null, lado.M.COMEDOR)).toBe(false)
  })

  describe('red de seguridad: módulo fuera del catálogo', () => {
    afterEach(() => vi.restoreAllMocks())

    it('un typo devuelve false Y avisa en consola', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(lado.tiene('hospital', 'hospitl')).toBe(false)
      expect(spy).toHaveBeenCalledOnce()
    })

    it('una constante inexistente (undefined) también avisa', () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(lado.tiene('hospital', lado.M.NO_EXISTE)).toBe(false)
      expect(spy).toHaveBeenCalledOnce()
    })
  })

  describe('pantallas que ofrece la unidad', () => {
    it('una unidad de un solo módulo ofrece lo suyo y no lo ajeno', () => {
      expect(lado.ofrece('comedor', F.SCANNER)).toBe(true)
      expect(lado.ofrece('comedor', F.COMANDAS)).toBe(false)
      expect(lado.ofrece('hospital', F.COMANDAS)).toBe(true)
      expect(lado.ofrece('hospital', F.SCANNER)).toBe(false)
      expect(lado.ofrece('retail', F.POS)).toBe(true)
      expect(lado.ofrece('comedor', F.POS)).toBe(false)
    })

    /* 🚨 El caso que motiva todo: la UNIÓN. No hay una sola regla escrita para
       "comedor y hospital a la vez"; sale de sumar los dos módulos. */
    it('una unidad dual ofrece la UNIÓN de sus dos módulos', () => {
      const dual = lado.pantallasDe('comedor,hospital')
      for (const f of [...lado.pantallasDe('comedor'), ...lado.pantallasDe('hospital')])
        expect(dual.has(f), `la unidad dual no ofrece "${f}"`).toBe(true)
      expect(dual.has(F.SCANNER)).toBe(true)
      expect(dual.has(F.COMANDAS)).toBe(true)
      expect(dual.has(F.POS)).toBe(false)
    })

    it('las transversales las ofrece cualquier unidad', () => {
      for (const t of ['comedor', 'hospital', 'retail', 'comedor,hospital'])
        for (const f of datos.transversales)
          expect(lado.ofrece(t, f), `${t} / ${f}`).toBe(true)
    })

    it('sin tipo conocido solo se ofrece lo transversal', () => {
      expect([...lado.pantallasDe(null)].sort()).toEqual([...datos.transversales].sort())
    })
  })
})

describe('cableado: los dos lados leen el mismo archivo', () => {
  it('los módulos y las constantes son los mismos', () => {
    expect(cliente.M).toEqual(servidor.M)
    expect(cliente.MODULOS).toEqual(servidor.MODULOS)
    expect(cliente.EXCLUSIVOS).toEqual(servidor.EXCLUSIVOS)
    expect(cliente.TRANSVERSALES).toEqual(servidor.TRANSVERSALES)
    expect(cliente.REQUIERE).toEqual(servidor.REQUIERE)
    expect(cliente.VE_ADEMAS).toEqual(servidor.VE_ADEMAS)
  })

  it('las constantes M son los nombres de los módulos', () => {
    expect(Object.values(servidor.M).sort()).toEqual([...servidor.MODULOS].sort())
  })

  it('leer y escribir dan lo mismo en ambos lados para todos los casos', () => {
    for (const [entrada] of LECTURA)
      expect(cliente.modulosDe(entrada), `modulosDe(${JSON.stringify(entrada)})`)
        .toEqual(servidor.modulosDe(entrada))
    for (const [entrada] of ESCRITURA)
      expect(cliente.normalizarTipo(entrada), `normalizarTipo(${JSON.stringify(entrada)})`)
        .toBe(servidor.normalizarTipo(entrada))
  })

  it('las pantallas que ofrece cada combinación son las mismas en ambos lados', () => {
    for (const t of ['comedor', 'hospital', 'retail', 'comedor,hospital', null])
      expect([...cliente.pantallasDe(t)].sort()).toEqual([...servidor.pantallasDe(t)].sort())
  })
})
