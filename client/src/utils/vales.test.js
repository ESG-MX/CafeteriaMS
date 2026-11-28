import { describe, it, expect } from 'vitest'
import {
  MAX_LINEAS_VALE, MAX_FORANEOS_POR_COMIDA, MSG_LIMITE, COMIDAS, hoyLocal,
  esFormatoSimple, esDualSimple, ocultaPrecioDeTicket, esForanea, esDePacienteVale, agruparValesPacientes, agruparForaneosDelDia, pestanasDeVales, pestanaActiva,
  agregarLineasVale, agregarForanea, totalForaneos,
  validarVale, errorDeFirma, armarPayloadPacientes, armarPayloadForaneos,
  agruparPacientes, agruparForaneos, foliosDelDia, etiquetaComida, pluralComida, cantidadComida,
} from './vales'

/* ─────────────────────────────────────────────────────────────────────────
   Lógica de la pantalla de Vales (Demo Simple). vitest corre en `node` y no monta
   React, así que todo lo que decide la pantalla está aquí. docs/BACKLOG.md → U20.
───────────────────────────────────────────────────────────────────────── */

const DIETA = { id: 7, name: 'Dieta normal' }
const base = (extra = {}) => ({ meal: 'comida', floor: '5', dieta: DIETA, cantidad: 1, ...extra })

describe('pestañas por FORMATO de la unidad', () => {
  const simple = { modoComanda: 'simple', usaCenso: false, tipo: 'comedor,hospital' }   // la dual
  const detallado = { modoComanda: 'detailed', usaCenso: true }

  it('🚨 la DUAL simple (comedor + hospital, sin censo) ve solo Pacientes y Foráneos: Colaciones y Servicios son de Demo Company C', () => {
    expect(pestanasDeVales(simple).map(p => p.id)).toEqual(['pacientes', 'foraneos'])
    expect(esDualSimple(simple)).toBe(true)
  })

  it('una dual con formato detallado o con censo NO se oculta nada', () => {
    expect(esDualSimple({ modoComanda: 'detailed', usaCenso: false, tipo: 'comedor,hospital' })).toBe(false)
    expect(esDualSimple({ modoComanda: 'simple', usaCenso: true, tipo: 'comedor,hospital' })).toBe(false)
    expect(pestanasDeVales({ modoComanda: 'detailed', usaCenso: true, tipo: 'comedor,hospital' }).map(p => p.id))
      .toEqual(['vales', 'colaciones', 'servicios'])
  })

  it('un hospital simple SIN comedor conserva Colaciones y Servicios', () => {
    expect(esDualSimple({ modoComanda: 'simple', usaCenso: false, tipo: 'hospital' })).toBe(false)
    expect(esDualSimple(null)).toBe(false)
  })

  it('🚨 los foráneos se cobran por comedor: un hospital SIN comedor no ve la pestaña Foráneos', () => {
    const soloHospital = { modoComanda: 'simple', usaCenso: false, tipo: 'hospital' }
    expect(pestanasDeVales(soloHospital).map(p => p.id)).toEqual(['pacientes', 'colaciones', 'servicios'])
  })

  it('🚨 Demo Company C (detallado con censo) conserva las de siempre: NO ve Foráneos ni Pacientes por piso', () => {
    expect(pestanasDeVales(detallado).map(p => p.id)).toEqual(['vales', 'colaciones', 'servicios'])
  })

  it('detallado SIN censo o simple CON censo tampoco entran: son configuraciones de Demo Company C', () => {
    expect(esFormatoSimple({ modoComanda: 'detailed', usaCenso: false })).toBe(false)
    expect(esFormatoSimple({ modoComanda: 'simple', usaCenso: true })).toBe(false)
  })

  it('🚨 mientras no se sabe la unidad NO se adivina: null (nada de dibujar el formulario equivocado)', () => {
    expect(pestanasDeVales(null)).toBeNull()
    expect(pestanasDeVales(undefined)).toBeNull()
    expect(esFormatoSimple(null)).toBe(false)
    expect(pestanaActiva(null, 'pacientes')).toBeNull()
  })

  it('la pestaña activa es la elegida si existe; si no, la primera de ESA unidad', () => {
    const p = pestanasDeVales(simple)
    expect(pestanaActiva(p, 'foraneos')).toBe('foraneos')
    expect(pestanaActiva(p, 'vales')).toBe('pacientes')      // quedó de otra unidad
    expect(pestanaActiva(pestanasDeVales(detallado), 'pacientes')).toBe('vales')
  })

  it('un modo desconocido o ausente cuenta como simple (igual que Facturación)', () => {
    expect(esFormatoSimple({ usaCenso: false })).toBe(true)
  })
})

describe('agregarLineasVale — vale de pacientes', () => {
  it('cada charola es una línea INDEPENDIENTE, con su comida, su piso y su comentario vacío', () => {
    const { lines } = agregarLineasVale([], base({ cantidad: 3 }))
    expect(lines).toHaveLength(3)
    expect(lines.every(l => l.meal === 'comida' && l.floor === '5' && l.diet_id === 7 && l.diet_name === 'Dieta normal' && l.comments === '')).toBe(true)
    expect(new Set(lines.map(l => l.id)).size).toBe(3)
  })

  it('🔑 un vale abarca varias comidas Y varios pisos: se van acumulando', () => {
    let l = agregarLineasVale([], base({ meal: 'desayuno', floor: 'Quinto Piso', cantidad: 2 })).lines
    l = agregarLineasVale(l, base({ meal: 'comida', floor: 'PB' })).lines
    l = agregarLineasVale(l, base({ meal: 'cena', floor: 'Quinto Piso', cantidad: 2 })).lines
    expect(l.map(x => `${x.meal}|${x.floor}`)).toEqual([
      'desayuno|Quinto Piso', 'desayuno|Quinto Piso', 'comida|PB', 'cena|Quinto Piso', 'cena|Quinto Piso',
    ])
  })

  it('el piso se limpia (espacios) y se valida igual que la captura por piso', () => {
    expect(agregarLineasVale([], base({ floor: '  Cuarto   Piso ' })).lines[0].floor).toBe('Cuarto Piso')
    expect(agregarLineasVale([], base({ floor: '' })).error).toMatch(/piso/i)
    expect(agregarLineasVale([], base({ floor: '5<script>' })).error).toMatch(/Piso inválido/)
  })

  it('pide servicio, dieta y una cantidad entera de 1 o más', () => {
    expect(agregarLineasVale([], base({ meal: '' })).error).toMatch(/servicio/i)
    expect(agregarLineasVale([], base({ meal: 'merienda' })).error).toMatch(/servicio/i)
    expect(agregarLineasVale([], base({ dieta: null })).error).toMatch(/dieta/i)
    for (const c of [0, -2, 1.5, 'abc', '', null]) expect(agregarLineasVale([], base({ cantidad: c })).error).toMatch(/cantidad/i)
  })

  it('nunca agrega a medias: si hay error, no cambia la lista', () => {
    const l = agregarLineasVale([], base()).lines
    expect(agregarLineasVale(l, base({ cantidad: 0 })).lines).toBeUndefined()
    expect(l).toHaveLength(1)
  })

  it('🚨 150 líneas caben; la 151 dice «Límite superado para esta operación» (sin límite visible antes)', () => {
    expect(MAX_LINEAS_VALE).toBe(150)
    const llena = agregarLineasVale([], base({ cantidad: 150 })).lines
    expect(llena).toHaveLength(150)
    const r = agregarLineasVale(llena, base())
    expect(r.error).toContain(MSG_LIMITE)
    expect(r.lines).toBeUndefined()
  })

  it('un solo «Agregar» que se pasaría del tope tampoco agrega nada', () => {
    const l = agregarLineasVale([], base({ cantidad: 100 })).lines
    expect(agregarLineasVale(l, base({ cantidad: 51 })).error).toContain(MSG_LIMITE)
    expect(agregarLineasVale(l, base({ cantidad: 50 })).lines).toHaveLength(150)
  })

  it('no hay un tope por vez más chico que el del vale (se puede agregar 40 de golpe)', () => {
    expect(agregarLineasVale([], base({ cantidad: 40 })).lines).toHaveLength(40)
  })
})

describe('agregarForanea — vale de foráneos', () => {
  it('agrega por comida, en el orden desayuno → comida → cena', () => {
    let l = agregarForanea([], 'cena', 3).lines
    l = agregarForanea(l, 'desayuno', 3).lines
    l = agregarForanea(l, 'comida', 2).lines
    expect(l.map(x => [x.meal, x.qty])).toEqual([['desayuno', 3], ['comida', 2], ['cena', 3]])
    expect(totalForaneos(l)).toBe(8)
  })

  it('agregar otra vez la MISMA comida suma, no repite renglón (y conserva su id)', () => {
    const a = agregarForanea([], 'comida', 2).lines
    const b = agregarForanea(a, 'comida', 3).lines
    expect(b).toHaveLength(1)
    expect(b[0].qty).toBe(5)
    expect(b[0].id).toBe(a[0].id)
  })

  it('🚨 el tope es por comida: 500 pasa, 501 dice «Límite superado para esta operación»', () => {
    expect(MAX_FORANEOS_POR_COMIDA).toBe(500)
    expect(agregarForanea([], 'comida', 500).lines[0].qty).toBe(500)
    expect(agregarForanea([], 'comida', 501).error).toContain(MSG_LIMITE)
    const a = agregarForanea([], 'comida', 300).lines
    expect(agregarForanea(a, 'comida', 201).error).toContain(MSG_LIMITE)
    expect(agregarForanea(a, 'cena', 500).lines).toHaveLength(2)     // otra comida no suma
  })

  it('cantidad entera de 1 o más y comida válida', () => {
    for (const c of [0, -1, 1.5, 'x', '', null]) expect(agregarForanea([], 'comida', c).error).toMatch(/cantidad/i)
    expect(agregarForanea([], 'merienda', 2).error).toMatch(/servicio/i)
  })

  it('totalForaneos tolera vacío', () => {
    expect(totalForaneos([])).toBe(0)
  })
})

describe('validarVale — antes de abrir la firma', () => {
  const hoy = '2026-10-16'
  const lineasP = agregarLineasVale([], base()).lines
  const lineasF = agregarForanea([], 'comida', 2).lines
  const ok = (extra = {}) => ({ authorized_by: 'Dra. Ana', service_date: hoy, lines: lineasP, ...extra })

  it('un vale completo está listo (null)', () => {
    expect(validarVale('paciente', ok(), hoy)).toBeNull()
    expect(validarVale('foraneo', ok({ lines: lineasF }), hoy)).toBeNull()
  })

  it('🚨 sin quién autoriza no se puede firmar', () => {
    expect(validarVale('paciente', ok({ authorized_by: '   ' }), hoy)).toMatch(/quién autoriza/)
    expect(validarVale('paciente', ok({ authorized_by: undefined }), hoy)).toMatch(/quién autoriza/)
    expect(validarVale('paciente', ok({ authorized_by: 'x'.repeat(256) }), hoy)).toMatch(/demasiado largo/)
  })

  it('no a una fecha pasada, sí a hoy y al futuro', () => {
    expect(validarVale('paciente', ok({ service_date: '2026-10-15' }), hoy)).toMatch(/anterior a hoy/)
    expect(validarVale('paciente', ok({ service_date: '2026-10-17' }), hoy)).toBeNull()
  })

  it('al menos una línea, con el mensaje de cada pestaña', () => {
    expect(validarVale('paciente', ok({ lines: [] }), hoy)).toMatch(/al menos una dieta/)
    expect(validarVale('foraneo', ok({ lines: [] }), hoy)).toMatch(/al menos un servicio/)
  })

  it('el comentario de una línea y la nota no pasan de 200', () => {
    const larga = lineasP.map((l, i) => i === 0 ? { ...l, comments: 'x'.repeat(201) } : l)
    expect(validarVale('paciente', ok({ lines: larga }), hoy)).toMatch(/Línea 1: el comentario/)
    expect(validarVale('foraneo', ok({ lines: lineasF, comments: 'x'.repeat(201) }), hoy)).toMatch(/La nota/)
  })

  it('la firma es aparte y obligatoria', () => {
    expect(errorDeFirma('')).toMatch(/Falta la firma/)
    expect(errorDeFirma(null)).toMatch(/Falta la firma/)
    expect(errorDeFirma('data:image/png;base64,AAAA')).toBeNull()
  })

  it('hoyLocal da la fecha que se ve (AAAA-MM-DD)', () => {
    expect(hoyLocal()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})

describe('payloads — lo que viaja al servidor', () => {
  const lineas = [
    ...agregarLineasVale([], base({ meal: 'desayuno', floor: ' Quinto  Piso ' })).lines,
    ...agregarLineasVale([], base({ meal: 'cena', floor: 'PB' })).lines.map(l => ({ ...l, comments: '  sin sal ' })),
  ]

  it('pacientes: autorizado limpio, fecha, firma y las líneas con comida, piso, dieta y comentario', () => {
    const p = armarPayloadPacientes({ authorized_by: '  Dra.   Ana ', service_date: '2026-10-16', lines: lineas }, 'data:image/png;base64,AAAA', { client_id: 19 })
    expect(p).toEqual({
      client_id: 19, authorized_by: 'Dra. Ana', service_date: '2026-10-16', signature: 'data:image/png;base64,AAAA',
      lines: [
        { meal: 'desayuno', floor: 'Quinto Piso', diet_id: 7, comments: '' },
        { meal: 'cena', floor: 'PB', diet_id: 7, comments: 'sin sal' },
      ],
    })
  })

  it('no manda ids internos, nombres de dieta ni nada que el servidor no lea', () => {
    const p = armarPayloadPacientes({ authorized_by: 'a', service_date: 'x', lines: lineas }, 'f')
    expect(Object.keys(p.lines[0]).sort()).toEqual(['comments', 'diet_id', 'floor', 'meal'])
  })

  it('foráneos: solo comida y cantidad — SIN personas, piso ni dieta', () => {
    const l = agregarForanea(agregarForanea([], 'desayuno', 3).lines, 'cena', 3).lines
    const p = armarPayloadForaneos({ authorized_by: 'Dra. Ana', service_date: '2026-10-16', lines: l, comments: ' rotación ' }, 'firma', { client_id: 19 })
    expect(p).toEqual({
      client_id: 19, authorized_by: 'Dra. Ana', service_date: '2026-10-16', signature: 'firma', comments: 'rotación',
      lines: [{ meal: 'desayuno', qty: 3 }, { meal: 'cena', qty: 3 }],
    })
  })
})

describe('agruparPacientes — «Vales del día»: servicio → piso → dieta', () => {
  const vales = [
    { id: 1, lineas: [
      { meal: 'desayuno', piso: 'Quinto Piso', dieta: 'Dieta normal', n: 2 },
      { meal: 'comida', piso: 'Segundo Piso', dieta: 'Dieta normal', n: 2 },
    ] },
    { id: 2, lineas: [
      { meal: 'comida', piso: 'Piso Planta Baja', dieta: 'Dieta normal', n: 3 },
      { meal: 'comida', piso: 'Segundo Piso', dieta: 'Dieta nefropata', n: 1 },
      { meal: 'cena', piso: 'Segundo Piso', dieta: 'Dieta nefropata', n: 1 },
    ] },
  ]

  it('el total y el de cada servicio suman las charolas', () => {
    const g = agruparPacientes(vales)
    expect(g.total).toBe(9)
    expect(g.servicios.map(s => [s.meal, s.total])).toEqual([['desayuno', 2], ['comida', 6], ['cena', 1]])
  })

  it('agrupa por piso dentro de cada servicio, juntando lo del MISMO piso de vales distintos', () => {
    const comida = agruparPacientes(vales).servicios.find(s => s.meal === 'comida')
    expect(comida.pisos.map(p => [p.piso, p.total])).toEqual([['Piso Planta Baja', 3], ['Segundo Piso', 3]])
    const segundo = comida.pisos.find(p => p.piso === 'Segundo Piso')
    expect(segundo.dietas).toEqual([{ dieta: 'Dieta nefropata', n: 1 }, { dieta: 'Dieta normal', n: 2 }].sort((a, b) => b.n - a.n))
  })

  it('el mismo piso escrito distinto (mayúsculas, espacios) se junta', () => {
    const g = agruparPacientes([{ lineas: [
      { meal: 'comida', piso: 'Piso 5', dieta: 'X', n: 1 }, { meal: 'comida', piso: ' piso  5 ', dieta: 'X', n: 2 },
    ] }])
    expect(g.servicios[0].pisos).toHaveLength(1)
    expect(g.servicios[0].pisos[0].total).toBe(3)
  })

  it('los pisos van en orden NUMÉRICO («2» antes que «10»)', () => {
    const g = agruparPacientes([{ lineas: ['10', '2', '1'].map(p => ({ meal: 'comida', piso: p, dieta: 'X', n: 1 })) }])
    expect(g.servicios[0].pisos.map(p => p.piso)).toEqual(['1', '2', '10'])
  })

  it('las dietas de un piso van de la más pedida a la menos', () => {
    const g = agruparPacientes([{ lineas: [
      { meal: 'comida', piso: '5', dieta: 'A', n: 1 }, { meal: 'comida', piso: '5', dieta: 'B', n: 4 }, { meal: 'comida', piso: '5', dieta: 'C', n: 2 },
    ] }])
    expect(g.servicios[0].pisos[0].dietas.map(d => d.dieta)).toEqual(['B', 'C', 'A'])
  })

  it('solo salen los servicios que tienen algo, siempre en su orden natural', () => {
    const g = agruparPacientes([{ lineas: [{ meal: 'cena', piso: '1', dieta: 'X', n: 1 }, { meal: 'desayuno', piso: '1', dieta: 'X', n: 1 }] }])
    expect(g.servicios.map(s => s.meal)).toEqual(['desayuno', 'cena'])
  })

  it('sin vales, o con líneas vacías, el total es 0', () => {
    expect(agruparPacientes([])).toEqual({ total: 0, servicios: [] })
    expect(agruparPacientes(undefined)).toEqual({ total: 0, servicios: [] })
    expect(agruparPacientes([{ lineas: [{ meal: 'comida', piso: '1', dieta: 'X', n: 0 }] }]).total).toBe(0)
  })
})

describe('agruparForaneos y folios del día', () => {
  it('suma las cantidades por servicio entre varios vales', () => {
    const g = agruparForaneos([
      { lineas: [{ meal: 'desayuno', qty: 3 }, { meal: 'cena', qty: 3 }] },
      { lineas: [{ meal: 'desayuno', qty: 1 }, { meal: 'comida', qty: 2 }] },
    ])
    expect(g).toEqual({
      total: 9,
      servicios: [
        { meal: 'desayuno', label: 'Desayuno', plural: 'Desayunos', total: 4 },
        { meal: 'comida', label: 'Comida', plural: 'Comidas', total: 2 },
        { meal: 'cena', label: 'Cena', plural: 'Cenas', total: 3 },
      ],
    })
  })

  it('sin vales no hay nada', () => {
    expect(agruparForaneos([])).toEqual({ total: 0, servicios: [] })
    expect(agruparForaneos(undefined)).toEqual({ total: 0, servicios: [] })
  })

  it('los folios del día conservan el orden que manda el servidor', () => {
    const f = foliosDelDia([
      { id: 2, folio: 'DEMOE31-V00002', authorized_by: 'B', total: 8, created_at: '2026-10-16T15:00:00Z' },
      { id: 1, folio: 'DEMOE31-V00001', authorized_by: 'A', total: 4, created_at: '2026-10-16T14:00:00Z' },
    ])
    expect(f.map(x => x.folio)).toEqual(['DEMOE31-V00002', 'DEMOE31-V00001'])
    expect(f[0]).toEqual({ id: 2, folio: 'DEMOE31-V00002', autoriza: 'B', total: 8, hora: '2026-10-16T15:00:00Z' })
    expect(foliosDelDia(undefined)).toEqual([])
  })

  it('los folios llevan la nota del vale solo si la tiene', () => {
    const f = foliosDelDia([
      { id: 2, folio: 'F2', authorized_by: 'B', total: 8, nota: 'Esta es una nota' },
      { id: 1, folio: 'F1', authorized_by: 'A', total: 4 },
    ])
    expect(f[0].nota).toBe('Esta es una nota')
    expect(f[1]).not.toHaveProperty('nota')
  })

  it('las etiquetas de las comidas', () => {
    expect(COMIDAS.map(c => c.key)).toEqual(['desayuno', 'comida', 'cena'])
    expect(etiquetaComida('cena')).toBe('Cena')
    expect(pluralComida('desayuno')).toBe('Desayunos')
    expect(etiquetaComida('otra')).toBe('otra')
  })
})

describe('cantidadComida', () => {
  it('singular con 1 y plural con más', () => {
    expect(cantidadComida('desayuno', 1)).toBe('1 desayuno')
    expect(cantidadComida('cena', 1)).toBe('1 cena')
    expect(cantidadComida('comida', 2)).toBe('2 comidas')
    expect(cantidadComida('cena', '3')).toBe('3 cenas')
  })
})

describe('ocultaPrecioDeTicket — filas crudas de clients', () => {
  const dual = { type: 'comedor,hospital', comanda_mode: 'simple', uses_census: 0 }

  it('la dual simple sin censo oculta el precio', () => {
    expect(ocultaPrecioDeTicket(dual)).toBe(true)
  })

  it('las demás NO: comedor solo, hospital solo, dual detallada o con censo', () => {
    expect(ocultaPrecioDeTicket({ ...dual, type: 'comedor' })).toBe(false)
    expect(ocultaPrecioDeTicket({ ...dual, type: 'hospital' })).toBe(false)
    expect(ocultaPrecioDeTicket({ ...dual, comanda_mode: 'detailed' })).toBe(false)
    expect(ocultaPrecioDeTicket({ ...dual, uses_census: 1 })).toBe(false)
  })

  it('una fila sin type cuenta como comedor (default de la base): no oculta', () => {
    expect(ocultaPrecioDeTicket({ comanda_mode: 'simple', uses_census: 0 })).toBe(false)
  })
})

describe('agruparForaneosDelDia — «Personal Foráneos» en «Comandas del Día»: total, vales y servicios', () => {
  const f = (id, vale_id, meal, bulk_qty, extra = {}) =>
    ({ id, vale_id, vale_folio: 'V' + vale_id, meal, bulk_qty, bulk_concept: 'Foráneos', ...extra })

  it('el encabezado suma las raciones de TODOS los vales; cada vale trae su folio, su total y sus servicios', () => {
    const g = agruparForaneosDelDia([
      f(1, 7, 'cena', 1), f(2, 7, 'comida', 2), f(3, 7, 'desayuno', 1),   // vale 7: 4 raciones
      f(4, 8, 'desayuno', 1), f(5, 8, 'comida', 1), f(6, 8, 'cena', 1),   // vale 8: 3 raciones
    ])
    expect(g.total).toBe(7)
    expect(g.vales.map(v => [v.folio, v.total])).toEqual([['V7', 4], ['V8', 3]])
    expect(g.vales[0].servicios.map(s => [s.label, s.total])).toEqual([['Desayuno', 1], ['Comida', 2], ['Cena', 1]])   // en orden de comida
  })

  it('los vales conservan el orden en que llegaron', () => {
    const g = agruparForaneosDelDia([f(1, 9, 'cena', 3), f(2, 7, 'comida', 1)])
    expect(g.vales.map(v => v.folio)).toEqual(['V9', 'V7'])
  })

  it('un renglón por comida aunque el vale traiga varias comandas de la misma', () => {
    const g = agruparForaneosDelDia([f(1, 7, 'comida', 2), f(2, 7, 'comida', 3)])
    expect(g.vales[0].servicios).toEqual([{ meal: 'comida', label: 'Comida', total: 5 }])
    expect(g.total).toBe(5)
  })

  it('🚨 ignora lo que NO es de foráneos (colaciones, Hermanos, charolas de piso)', () => {
    const g = agruparForaneosDelDia([
      f(1, 7, 'comida', 2),
      { id: 2, meal: 'colacion_matutina', bulk_qty: 15, bulk_concept: null },
      { id: 3, meal: 'comida', bulk_qty: 4, bulk_concept: 'Hermanos' },
      { id: 4, meal: 'cena', bed_number: '4to' },
    ])
    expect(g.total).toBe(2)
    expect(g.vales).toHaveLength(1)
    expect(esForanea({ bulk_concept: 'Foráneos' })).toBe(true)
    expect(esForanea({ bulk_concept: 'Hermanos' })).toBe(false)
  })

  it('la nota del vale sale del comentario de sus comandas (la primera con texto); sin texto no hay nota', () => {
    const g = agruparForaneosDelDia([
      f(1, 7, 'desayuno', 1, { comments: '' }),
      f(2, 7, 'comida', 2, { comments: ' Comida para el personal foráneo ' }),
      f(3, 8, 'cena', 1, { comments: null }),
    ])
    expect(g.vales[0].nota).toBe('Comida para el personal foráneo')
    expect(g.vales[1]).not.toHaveProperty('nota')
  })

  it('una comanda de foráneos sin vale no se pierde: entra como un vale más, sin folio', () => {
    const g = agruparForaneosDelDia([f(5, null, 'comida', 2, { vale_folio: null }), f(6, 9, 'cena', 1)])
    expect(g.vales.map(v => v.folio)).toEqual(['—', 'V9'])
    expect(g.total).toBe(3)
  })

  it('sin foráneos devuelve null: la tarjeta no se dibuja', () => {
    expect(agruparForaneosDelDia([])).toBeNull()
    expect(agruparForaneosDelDia(undefined)).toBeNull()
    expect(agruparForaneosDelDia([{ id: 1, meal: 'comida', bed_number: '2' }])).toBeNull()
  })
})

describe('agruparValesPacientes — «Vales Pacientes» en «Comandas del Día»', () => {
  const p = (id, vale_id, folio, meal, bed, diet, extra = {}) =>
    ({ id, vale_id, vale_folio: folio, meal, bed_number: bed, diet_name: diet, ...extra })

  it('un vale: total de dietas, y dentro servicio → piso → dieta con cuántas', () => {
    const g = agruparValesPacientes([
      p(1, 80, 'V80', 'desayuno', 'Planta Baja', 'Dieta nefropata'),
      p(2, 80, 'V80', 'desayuno', 'Torre', 'Nutricion Enteral'),
      p(3, 80, 'V80', 'comida', 'Quinto Piso', 'HIPOHIDROCARBONADA'),
      p(4, 80, 'V80', 'comida', 'Quinto Piso', 'HIPOHIDROCARBONADA'),
    ])
    expect(g.total).toBe(4)
    const v = g.vales[0]
    expect(v.folio).toBe('V80')
    expect(v.total).toBe(4)
    expect(v.servicios.map(s => [s.label, s.total])).toEqual([['Desayuno', 2], ['Comida', 2]])   // en orden de comida
    expect(v.servicios[0].pisos.map(x => [x.piso, x.total])).toEqual([['Planta Baja', 1], ['Torre', 1]])
    expect(v.servicios[1].pisos[0].dietas).toEqual([{ dieta: 'HIPOHIDROCARBONADA', total: 2 }])   // mismas dietas se cuentan
  })

  it('varios vales: el total de la tarjeta los suma y cada uno conserva el suyo, en orden de llegada', () => {
    const g = agruparValesPacientes([p(1, 9, 'V9', 'cena', '4', 'A'), p(2, 7, 'V7', 'cena', '4', 'A'), p(3, 7, 'V7', 'cena', '5', 'B')])
    expect(g.total).toBe(3)
    expect(g.vales.map(v => [v.folio, v.total])).toEqual([['V9', 1], ['V7', 2]])
  })

  it('"Piso 5" y "piso  5" son el mismo piso dentro de un vale', () => {
    const g = agruparValesPacientes([p(1, 7, 'V7', 'comida', 'Piso 5', 'A'), p(2, 7, 'V7', 'comida', ' piso  5 ', 'A')])
    expect(g.vales[0].servicios[0].pisos).toHaveLength(1)
    expect(g.vales[0].servicios[0].pisos[0].total).toBe(2)
  })

  it('🚨 solo son de pacientes las comandas con vale que NO son de foráneos; las de comanda normal y Demo Company C no entran', () => {
    const lista = [
      p(1, 7, 'V7', 'comida', '4', 'A'),
      { id: 2, meal: 'comida', bed_number: '4', diet_name: 'A' },                                         // comanda normal
      { id: 3, vale_id: 8, vale_folio: 'V8', meal: 'cena', bulk_qty: 2, bulk_concept: 'Foráneos' },     // foráneos
      { id: 4, meal: 'comida', patient_name: 'Ana', vale_authorized_by: 'X' },                           // vale de Demo Company C (sin cabecera)
    ]
    expect(lista.map(esDePacienteVale)).toEqual([true, false, false, false])
    expect(agruparValesPacientes(lista).total).toBe(1)
  })

  it('sin piso no se pierde: va en «Sin piso»', () => {
    const g = agruparValesPacientes([p(1, 7, 'V7', 'comida', '', 'A')])
    expect(g.vales[0].servicios[0].pisos[0].piso).toBe('Sin piso')
  })

  it('sin vales de pacientes devuelve null: la tarjeta no se dibuja', () => {
    expect(agruparValesPacientes([])).toBeNull()
    expect(agruparValesPacientes(undefined)).toBeNull()
  })
})
