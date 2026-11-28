import { describe, it, expect, vi } from 'vitest'
import { normalizarUnidad, pedirUnidad } from './unidad.js'

/* ─────────────────────────────────────────────────────────────────────────
   CONFIGURACIÓN DE LA UNIDAD.

   Lo que se defiende aquí es la distinción que ya falló tres veces: un
   default se aplica a una fila QUE LLEGÓ; si no llegó, la respuesta es null
   y la pantalla no dibuja. Ver CLAUDE.md → Dos trampas.
───────────────────────────────────────────────────────────────────────── */

const HOSPITAL = { id: 1, name: 'Demo Company C', type: 'hospital' }

describe('normalizarUnidad', () => {
  /* 🚨 El corazón del asunto: sin fila no hay configuración que suponer. */
  it.each([[null], [undefined], ['']])('sin fila (%s) devuelve null, no defaults', (v) => {
    expect(normalizarUnidad(v)).toBe(null)
  })

  it('aplica los defaults de una fila que sí llegó', () => {
    const u = normalizarUnidad({ id: 1 })
    expect(u).toMatchObject({
      tipo: 'comedor', esHospital: false, esRetail: false,
      modoComanda: 'simple', ticketTemplate: 'auto', modoImpresion: 'thermal',
      modoSemana: 'lunes', marcaReporte: 'operador', horaCierre: '22:00',
      offsetHorario: -6, impresionSilenciosa: true,
    })
  })

  /* Se conservan los nombres de la BD: si algún día se lee una columna nueva,
     está ahí aunque nadie la haya agregado al normalizador. */
  it('no pierde los campos crudos de la fila', () => {
    const u = normalizarUnidad({ ...HOSPITAL, rfc: 'XAXX010101000', code: 'DEMOC01' })
    expect(u.type).toBe('hospital')
    expect(u.rfc).toBe('XAXX010101000')
    expect(u.code).toBe('DEMOC01')
  })

  it.each([
    ['hospital', { esHospital: true,  esRetail: false }],
    ['retail',   { esHospital: false, esRetail: true }],
    ['comedor',  { esHospital: false, esRetail: false }],
    // Una unidad dual ES las dos cosas: antes `tipo === 'hospital'` le quitaba
    // Facturación y Cocina de Configuración.
    ['comedor,hospital', { esHospital: true, esRetail: false }],
    ['hospital,comedor', { esHospital: true, esRetail: false }],
  ])('resuelve el tipo %s', (type, esperado) => {
    expect(normalizarUnidad({ type })).toMatchObject(esperado)
  })

  /* ⚠️ Un offset 0 es UTC, no "sin configurar": con `||` la unidad se correría
     seis horas y el día terminaría a las 18:00. */
  it('respeta el offset horario 0 (UTC)', () => {
    expect(normalizarUnidad({ timezone_offset: 0 }).offsetHorario).toBe(0)
  })

  /* 🚨 Default 1: quien ya imprimía sigue imprimiendo. Si esta bandera
     naciera apagada, un comedor dejaría de entregar ticket sin avisar. */
  it('el ticket al cobrar solo se apaga con un 0 explícito', () => {
    expect(normalizarUnidad({ print_ticket: 0 }).imprimeTicket).toBe(false)
    expect(normalizarUnidad({ print_ticket: 1 }).imprimeTicket).toBe(true)
    expect(normalizarUnidad({}).imprimeTicket).toBe(true)
  })

  it('la impresión silenciosa solo se apaga con un 0 explícito', () => {
    expect(normalizarUnidad({ silent_print: 0 }).impresionSilenciosa).toBe(false)
    expect(normalizarUnidad({ silent_print: 1 }).impresionSilenciosa).toBe(true)
    expect(normalizarUnidad({}).impresionSilenciosa).toBe(true)
  })

  it('las banderas se exponen como booleanos', () => {
    const u = normalizarUnidad({ auto_meal: 1, uses_census: 0, auto_charge: 1, manages_diets: 0 })
    expect(u).toMatchObject({ autoMeal: true, usaCenso: false, autoCargo: true, gestionaDietas: false })
  })
})

describe('servicios de la unidad', () => {
  const conServicios = (services) => normalizarUnidad({ ...HOSPITAL, services })

  it('mapea los contratados', () => {
    expect(conServicios([{ service_type_id: 3, service_name: 'Comida', service_price: 73 }]).servicios)
      .toEqual([{ id: 3, name: 'Comida', price: 73 }])
  })

  /* Un servicio dado de baja no debe ofrecerse en el desplegable de cargos:
     asignarlo dejaría la comanda apuntando a un concepto que ya no se factura. */
  it('descarta los dados de baja', () => {
    const u = conServicios([
      { service_type_id: 1, service_name: 'Vigente', service_price: 73, service_active: 1 },
      { service_type_id: 2, service_name: 'De baja', service_price: 10, service_active: 0 },
    ])
    expect(u.servicios.map(s => s.name)).toEqual(['Vigente'])
  })

  it('sin servicios devuelve lista vacía, no undefined', () => {
    expect(normalizarUnidad(HOSPITAL).servicios).toEqual([])
  })
})

/* Los mapas los teclea un humano en Configuración: si se corrompen, la
   pantalla tiene que seguir abriendo para poder corregirlos. */
describe('mapas de facturación', () => {
  it('parsea el mapa de extras y las áreas dobles', () => {
    const u = normalizarUnidad({
      ...HOSPITAL,
      charge_extras_map: JSON.stringify({ proteina: 'Porción Doble' }),
      charge_double_areas: JSON.stringify(['UMAE']),
    })
    expect(u.extrasMap).toEqual({ proteina: 'Porción Doble' })
    expect(u.areasDobles).toEqual(['UMAE'])
  })

  it.each([[null], ['no es json'], [''], ['[1,2']])('un mapa inválido (%s) queda vacío', (v) => {
    const u = normalizarUnidad({ ...HOSPITAL, charge_extras_map: v, charge_double_areas: v })
    expect(u.extrasMap).toEqual({})
    expect(u.areasDobles).toEqual([])
  })

  // Un objeto donde se espera lista rompería cualquier .map() más adelante.
  it('unas áreas que no son lista quedan en lista vacía', () => {
    expect(normalizarUnidad({ ...HOSPITAL, charge_double_areas: '{"a":1}' }).areasDobles).toEqual([])
  })
})

/* ── PETICIÓN COMPARTIDA ──────────────────────────────────────────────────
   Configuración monta cuatro secciones a la vez y cada una pedía la misma
   fila por su cuenta: cinco viajes para una pantalla.                     */
describe('pedirUnidad', () => {
  it('comparte la petición en vuelo entre quienes preguntan a la vez', async () => {
    const traer = vi.fn(() => Promise.resolve(HOSPITAL))
    const [a, b, c] = await Promise.all([
      pedirUnidad(1, traer), pedirUnidad(1, traer), pedirUnidad(1, traer),
    ])
    expect(traer).toHaveBeenCalledTimes(1)
    expect(a.esHospital).toBe(true)
    expect(b).toBe(a)
    expect(c).toBe(a)
  })

  it('no comparte entre unidades distintas', async () => {
    const traer = vi.fn((id) => Promise.resolve({ ...HOSPITAL, id }))
    await Promise.all([pedirUnidad(1, () => traer(1)), pedirUnidad(2, () => traer(2))])
    expect(traer).toHaveBeenCalledTimes(2)
  })

  /* 🚨 NO es un caché: si lo fuera, guardar un ajuste en Configuración dejaría
     la pantalla mostrando el valor anterior. */
  it('vuelve a pedir una vez resuelta', async () => {
    const traer = vi.fn(() => Promise.resolve(HOSPITAL))
    await pedirUnidad(1, traer)
    await pedirUnidad(1, traer)
    expect(traer).toHaveBeenCalledTimes(2)
  })

  it('propaga el fallo y permite reintentar', async () => {
    const traer = vi.fn(() => Promise.reject(new Error('red caída')))
    await expect(pedirUnidad(1, traer)).rejects.toThrow('red caída')
    await expect(pedirUnidad(1, traer)).rejects.toThrow('red caída')
    expect(traer).toHaveBeenCalledTimes(2)
  })
})
