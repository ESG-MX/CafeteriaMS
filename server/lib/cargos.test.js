import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* ─────────────────────────────────────────────────────────────────────────
   REGLAS DE CARGO — lo que decide cuánto se le factura al hospital.

   Estas pruebas no simulan NADA: el módulo es puro, así que se le pasa la
   configuración de la unidad y se mira el plan. Esa es la razón de que la
   regla viva en lib/ y no dentro del servicio.

   Lo que más caro sale aquí es equivocarse por 2: una charola de más se
   factura y el cliente la objeta; una de menos se sirve y no se cobra.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { areaVaDoble, planDeCargos } = require('./cargos.js')

const BASE = 'Servicio de Alimentos'
const unidad = (extra = {}) => ({
  id: 1, auto_charge: 1, charge_base_service: BASE, ...extra,
})
const conAreas = (areas, extra = {}) =>
  unidad({ charge_double_areas: JSON.stringify(areas), ...extra })

// Plan en forma comparable: { 'Nombre del servicio': qty }
const plan = (client, comanda = {}) =>
  Object.fromEntries(planDeCargos(client, comanda).map(c => [c.nombre, c.qty]))

/* ── ÁREAS QUE SIEMPRE VAN DOBLES ─────────────────────────────────────────
   Pediatría manda una charola al paciente y otra al acompañante. Nadie la
   marca comanda por comanda porque la operación ya lo sabe — pero se factura
   Y se envía doble.                                                        */
describe('áreas que van dobles', () => {
  it('reconoce un área de la lista', () => {
    expect(areaVaDoble(conAreas(['UMAE']), 'UMAE')).toBe(true)
  })

  it('y no toca a las demás', () => {
    expect(areaVaDoble(conAreas(['UMAE']), 'San Benito de Menni')).toBe(false)
  })

  /* La lista se teclea en Configuración y el área viene del catálogo: un
     acento o un espacio de más dejarían de facturar la mitad sin avisar. */
  it.each([['umae'], ['  UMAE  '], ['Umae']])('casa "%s" pese a formato', (v) => {
    expect(areaVaDoble(conAreas(['UMAE']), v)).toBe(true)
  })

  it('ignora acentos', () => {
    expect(areaVaDoble(conAreas(['Pediatría']), 'pediatria')).toBe(true)
  })

  it.each([[null], [''], ['   ']])('un área vacía (%s) nunca va doble', (v) => {
    expect(areaVaDoble(conAreas(['UMAE']), v)).toBe(false)
  })

  it.each([[null], ['no es json'], ['{"a":1}']])('una lista inválida (%s) no truena', (v) => {
    expect(() => areaVaDoble({ charge_double_areas: v }, 'UMAE')).not.toThrow()
    expect(areaVaDoble({ charge_double_areas: v }, 'UMAE')).toBe(false)
  })
})

describe('plan de cargos', () => {
  /* La bandera es POR UNIDAD: el resto de los clientes sigue asignando el
     servicio a mano desde Cocina y no debe nacer con cargo. */
  it('sin auto_charge no cobra nada', () => {
    expect(planDeCargos(unidad({ auto_charge: 0 }), {})).toEqual([])
    expect(planDeCargos({}, {})).toEqual([])
  })

  it('una comanda normal cobra el servicio base una vez', () => {
    expect(plan(unidad())).toEqual({ [BASE]: 1 })
  })

  it('la doble charola son dos charolas completas, no un extra', () => {
    expect(plan(unidad(), { double_tray: 1 })).toEqual({ [BASE]: 2 })
  })

  it('un área doble cobra 2 sin que nadie lo marque', () => {
    expect(plan(conAreas(['UMAE']), { department: 'UMAE' })).toEqual({ [BASE]: 2 })
  })

  /* 🚨 La marca y la regla dicen lo MISMO. Si se multiplicaran, cada comanda
     marcada en pediatría facturaría 4 charolas donde salen 2. */
  it('área doble + double_tray sigue siendo 2, no 4', () => {
    expect(plan(conAreas(['UMAE']), { department: 'UMAE', double_tray: 1 }))
      .toEqual({ [BASE]: 2 })
  })

  it('sin servicio base configurado no hay renglón base', () => {
    expect(plan(unidad({ charge_base_service: null }))).toEqual({})
  })
})

/* ── PORCIONES EXTRA ──────────────────────────────────────────────────────
   Demo Company C controla ~10 conceptos operativos pero factura con 4 servicios: el
   mapa es esa reducción, y lo que cae en el mismo servicio SUMA qty en vez de
   mandar renglones idénticos. Ver CLAUDE.md → Cargo automático.            */
describe('porciones extra', () => {
  const MAPA = {
    proteina: 'Porción Doble', licuado: 'Porción Doble', batido: 'Porción Doble',
    carbohidratos: 'Servicios Adicionales', fruta: 'Servicios Adicionales',
  }
  const conMapa = (extra = {}) =>
    unidad({ charge_extras_map: JSON.stringify(MAPA), ...extra })

  it('cada opción marcada cobra su servicio', () => {
    expect(plan(conMapa(), { double_portion: 'proteina' }))
      .toEqual({ [BASE]: 1, 'Porción Doble': 1 })
  })

  // El caso real de la conciliación: 3 conceptos → 1 renglón de $105.
  it('agrupa los conceptos que caen en el mismo servicio', () => {
    expect(plan(conMapa(), { double_portion: 'proteina,licuado,batido' }))
      .toEqual({ [BASE]: 1, 'Porción Doble': 3 })
  })

  it('y los reparte entre servicios distintos', () => {
    expect(plan(conMapa(), { double_portion: 'proteina,carbohidratos,fruta' }))
      .toEqual({ [BASE]: 1, 'Porción Doble': 1, 'Servicios Adicionales': 2 })
  })

  /* Se registra para cocina —el paciente sí la recibe— pero no genera cargo.
     Facturar de menos se corrige; inventar un servicio no. */
  it('una opción sin entrada en el mapa no factura', () => {
    expect(plan(conMapa(), { double_portion: 'postre' })).toEqual({ [BASE]: 1 })
  })

  it('tolera espacios y separadores sueltos', () => {
    expect(plan(conMapa(), { double_portion: ' proteina , , fruta ' }))
      .toEqual({ [BASE]: 1, 'Porción Doble': 1, 'Servicios Adicionales': 1 })
  })

  /* El mapa es JSON tecleado en Configuración: si se corrompe, la comanda
     debe seguir naciendo con su cargo base y no tumbar la confirmación. */
  it.each([[null], ['no es json'], ['[]']])('un mapa inválido (%s) conserva la base', (v) => {
    expect(plan(unidad({ charge_extras_map: v }), { double_portion: 'proteina' }))
      .toEqual({ [BASE]: 1 })
  })

  // Si un extra apunta al mismo servicio que la base, es un renglón de 2.
  it('un extra que apunta al servicio base suma sobre él', () => {
    expect(plan(unidad({ charge_extras_map: JSON.stringify({ proteina: BASE }) }),
      { double_portion: 'proteina' })).toEqual({ [BASE]: 2 })
  })
})
