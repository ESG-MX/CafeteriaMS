import { describe, it, expect } from 'vitest'
import {
  guardar, leer, borrar, buscarEmpleado, serviciosEnHorario, elegirServicio,
  resolverCobro, antiguedadDias, estaFresca, DIAS_FRESCA, momentoLocal,
  antiguedadPlantillasDias, plantillasFrescas,
  guardarPlantillas, leerPlantillas, fuenteDePlantillas,
  buscarPorFacial, llavesDeCobro, SIN_CORRESPONDENCIA_FACIAL,
} from './copiaLocal.js'
import { diasSinEnlace } from '../../../shared/offline.json'

/* ─────────────────────────────────────────────────────────────────────────
   COPIA LOCAL DEL KIOSCO.

   Es lo que decide quién come cuando no hay red. Un error aquí no lo atrapa
   nadie en el momento: la persona se va con su comida y la diferencia con la
   central aparece al sincronizar, cuando ya no se puede deshacer.

   Lo que más se vigila es que decida IGUAL que el servidor. La regla de
   acceso no está copiada —el servidor manda el resultado— pero el orden de
   desempate entre servicios que comparten franja sí vive en los dos lados, y
   es justo donde ya falló una vez (Sores en Demo Company A).
───────────────────────────────────────────────────────────────────────── */

const UNIDAD = 3

// Demo Company A en pequeño: Personal y Sores comparten la franja de la mañana.
const COPIA = {
  client_id: UNIDAD,
  generada_en: '2026-08-28T12:00:00Z',
  empleados: [
    { id: 7,  numero: '70000001', nombre: 'Juan Pérez' },
    // 'facial' solo viene cuando existe: el servidor lo omite si es NULL.
    { id: 12, numero: '70000045', nombre: 'Ana López', facial: '5' },
  ],
  servicios: [
    { id: 2, nombre: 'Desayuno Personal', precio: 45 },
    { id: 3, nombre: 'Desayuno Sores',    precio: 30 },
    { id: 9, nombre: 'Comida',            precio: 73 },
  ],
  abiertos: [2, 9],                 // Sores (3) exige alta: no está aquí
  horarios: [
    { servicio: 2, dia: 2, inicio: '09:00', fin: '11:00' },
    { servicio: 3, dia: 2, inicio: '09:00', fin: '11:00' },
    { servicio: 9, dia: 2, inicio: '13:00', fin: '15:00' },
  ],
  acceso: {
    12: { propios: [3], bloqueados: [2] },   // Ana es de Sores
  },
}

const MARTES = 2
const almacenFalso = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
  }
}

describe('guardado', () => {
  it('lo guardado se vuelve a leer igual', () => {
    const s = almacenFalso()
    guardar(COPIA, s)
    expect(leer(UNIDAD, s).empleados).toHaveLength(2)
    borrar(s)
    expect(leer(UNIDAD, s)).toBeNull()
  })

  // Sin copia se opera como hoy; no se rompe la pantalla
  it('sin nada guardado devuelve null', () => {
    expect(leer(UNIDAD, almacenFalso())).toBeNull()
  })

  /* 🚨 `super_admin` cambia de empresa en el Scanner. Sin este filtro la
     terminal se quedaría con la copia de la anterior y aprobaría sin red a un
     empleado que no es de esa unidad, con los precios de otro contrato. */
  it('la copia de OTRA unidad no se usa', () => {
    const s = almacenFalso()
    guardar(COPIA, s)
    expect(leer(99, s)).toBeNull()
    expect(leer(UNIDAD, s)).not.toBeNull()
  })

  // Una copia guardada antes de esta regla no dice a quién pertenece
  it('una copia sin unidad tampoco se usa', () => {
    const s = almacenFalso()
    const { client_id, ...sinUnidad } = COPIA
    guardar(sinUnidad, s)
    expect(leer(UNIDAD, s)).toBeNull()
  })

  /* localStorage truena en modo privado o con el almacenamiento bloqueado.
     Perder la copia es un problema; que la terminal deje de arrancar, peor. */
  it('un almacén que truena no revienta', () => {
    const roto = { getItem: () => { throw new Error('x') }, setItem: () => { throw new Error('x') }, removeItem: () => { throw new Error('x') } }
    expect(guardar(COPIA, roto)).toBe(false)
    expect(leer(UNIDAD, roto)).toBeNull()
    expect(() => borrar(roto)).not.toThrow()
  })

  it('un JSON corrupto se lee como "sin copia"', () => {
    const s = almacenFalso()
    s.setItem('cms_copia_cobro', '{roto')
    expect(leer(UNIDAD, s)).toBeNull()
  })
})

/* Una copia vieja sigue sirviendo —empleados y horarios no cambian a diario—
   pero pasado el tope alguien dado de baja seguiría comiendo. Se avisa, no se
   bloquea: dejar a la unidad sin cobrar es peor que el riesgo que evita. */
describe('frescura', () => {
  const ahora = Date.parse('2026-08-28T12:00:00Z')

  /* 🔑 CABLEADO: el mismo número que el servidor usa para la gracia de
     renovación. Con dos límites distintos, la terminal diría "tengo datos
     buenos" y pediría contraseña al mismo tiempo. */
  it('la frescura sale del número compartido, no de una copia local', () => {
    expect(DIAS_FRESCA).toBe(diasSinEnlace)
  })

  it('recién generada es fresca', () => {
    expect(antiguedadDias(COPIA, ahora)).toBe(0)
    expect(estaFresca(COPIA, ahora)).toBe(true)
  })

  it('pasado el tope deja de serlo', () => {
    const vieja = ahora + (DIAS_FRESCA + 1) * 86_400_000
    expect(estaFresca(COPIA, vieja)).toBe(false)
  })

  it('sin fecha se trata como vieja, no como nueva', () => {
    expect(antiguedadDias({}, ahora)).toBe(Infinity)
    expect(estaFresca({}, ahora)).toBe(false)
  })
})

describe('búsqueda del empleado', () => {
  it('encuentra por número', () => {
    expect(buscarEmpleado(COPIA, '70000001').nombre).toBe('Juan Pérez')
  })

  // El número se teclea y las tarjetas traen ceros a la izquierda
  it('ignora espacios y ceros de más', () => {
    expect(buscarEmpleado(COPIA, ' 70000001 ')?.id).toBe(7)
    expect(buscarEmpleado(COPIA, '070000001')?.id).toBe(7)
  })

  it.each([[''], ['  '], [null], ['99999']])('no inventa un empleado con %s', (v) => {
    expect(buscarEmpleado(COPIA, v)).toBeNull()
  })
})

/* ─── RECONOCIMIENTO FACIAL ────────────────────────────────────────────────
   El lector emite SU consecutivo, que no es el número de empleado. Aquí se
   traduce contra la copia, y tiene que dar la misma persona que la central. */
describe('búsqueda por el ID del lector facial', () => {
  it('encuentra al empleado por el consecutivo del lector', () => {
    expect(buscarPorFacial(COPIA, '5')?.id).toBe(12)
  })

  /* 🚨 Son dos numeraciones distintas. El '5' del lector es Ana; si alguien
     tuviera el número de empleado 5, buscar por facial NO debe encontrarlo. */
  it('no confunde el consecutivo con el número de empleado', () => {
    const copia = {
      ...COPIA,
      empleados: [
        { id: 30, numero: '5', nombre: 'Otra persona' },   // sin facial
        { id: 12, numero: '70000045', nombre: 'Ana López', facial: '5' },
      ],
    }
    expect(buscarPorFacial(copia, '5')?.id).toBe(12)
    expect(buscarEmpleado(copia, '5')?.id).toBe(30)
  })

  /* ⚠️ La colación de Azure SQL es insensible a mayúsculas: si el kiosco
     cotejara sensible, rechazaría lo que la central aprueba. */
  it('ignora mayúsculas, como la base', () => {
    const copia = { ...COPIA, empleados: [{ id: 4, numero: '1', nombre: 'X', facial: 'a1b' }] }
    expect(buscarPorFacial(copia, 'A1B')?.id).toBe(4)
  })

  /* 🚨 Y NO quita los ceros de más, al revés que el número tecleado: esto lo
     emite una máquina, y colapsar "05" con "5" casaría a dos personas. */
  it('NO normaliza ceros a la izquierda', () => {
    const copia = { ...COPIA, empleados: [{ id: 4, numero: '1', nombre: 'X', facial: '05' }] }
    expect(buscarPorFacial(copia, '5')).toBeNull()
    expect(buscarPorFacial(copia, '05')?.id).toBe(4)
  })

  it('sin correspondencia no devuelve a nadie', () => {
    expect(buscarPorFacial(COPIA, '99')).toBeNull()
    expect(buscarPorFacial(COPIA, '')).toBeNull()
    expect(buscarPorFacial(COPIA, null)).toBeNull()
    // Juan no tiene 'facial': un identificador vacío no puede casar con él
    expect(buscarPorFacial({ empleados: [{ id: 7, numero: '1' }] }, undefined)).toBeNull()
  })
})

/* Con qué se busca según el método. Vive en la copia y no en el hook porque es
   una REGLA: el facial no puede caer al número de empleado. */
describe('llave de búsqueda por método', () => {
  it('el facial se busca por su columna', () => {
    expect(llavesDeCobro('external_device', '5')).toEqual({ facialId: '5' })
  })

  it('los demás métodos siguen yendo por número', () => {
    expect(llavesDeCobro('employee_number', 'A100')).toEqual({ numero: 'A100' })
    expect(llavesDeCobro(undefined, 'A100')).toEqual({ numero: 'A100' })
  })
})

describe('cobro facial sin red', () => {
  it('aprueba con el servicio de esa persona', () => {
    const r = resolverCobro(COPIA, { facialId: '5', dia: MARTES, hora: '09:30' })
    expect(r).toMatchObject({
      status: 'approved', employee_number: '70000045',
      service_name: 'Desayuno Sores', price: 30, local: true,
    })
  })

  /* Sin correspondencia NO se busca por número: el mensaje además manda al
     lugar correcto — la persona existe, falta unirla con el lector. */
  it('sin correspondencia rechaza con su propio motivo', () => {
    const r = resolverCobro(COPIA, { facialId: '70000001', dia: MARTES, hora: '09:30' })
    expect(r.status).toBe('rejected')
    expect(r.reason).toBe(SIN_CORRESPONDENCIA_FACIAL)
  })
})

describe('horario', () => {
  it('devuelve TODOS los servicios de la franja, no el primero', () => {
    expect(serviciosEnHorario(COPIA, { dia: MARTES, hora: '09:30' })).toEqual([2, 3])
  })

  it('los bordes entran', () => {
    expect(serviciosEnHorario(COPIA, { dia: MARTES, hora: '09:00' })).toContain(2)
    expect(serviciosEnHorario(COPIA, { dia: MARTES, hora: '11:00' })).toContain(2)
  })

  it('fuera de la franja no hay nada', () => {
    expect(serviciosEnHorario(COPIA, { dia: MARTES, hora: '11:01' })).toEqual([])
    expect(serviciosEnHorario(COPIA, { dia: 3, hora: '09:30' })).toEqual([])
  })
})

/* 🚨 EL DESEMPATE. Es la regla que ya falló una vez en producción: dos
   servicios en la misma franja y la elección quedando al azar. */
describe('elección entre servicios que comparten franja', () => {
  const franja = [2, 3]

  it('gana el que la persona tiene a su nombre', () => {
    expect(elegirServicio(COPIA, 12, franja)).toBe(3)     // Ana → Sores
  })

  it('quien no tiene fila propia usa el abierto', () => {
    expect(elegirServicio(COPIA, 7, franja)).toBe(2)      // Juan → Personal
  })

  /* Sores exige alta: no está en `abiertos`, así que nadie lo alcanza sin fila
     propia. Es lo que impide que los 37 dados de alta después del panel
     hereden un servicio de un grupo de cuatro personas. */
  it('un servicio que exige alta no se alcanza sin fila propia', () => {
    expect(elegirServicio(COPIA, 7, [3])).toBeNull()
  })

  it('un bloqueo explícito gana sobre el abierto', () => {
    expect(elegirServicio(COPIA, 12, [2])).toBeNull()     // Ana tiene 2 bloqueado
  })

  // El id del empleado llega como número y en el JSON la llave es texto
  it('la llave del acceso casa venga como número o como texto', () => {
    expect(elegirServicio({ ...COPIA, acceso: { '12': COPIA.acceso[12] } }, 12, franja)).toBe(3)
  })
})

describe('resolver el cobro completo', () => {
  const enHorario = { dia: MARTES, hora: '09:30' }

  it('aprueba con el servicio y el precio de la copia', () => {
    expect(resolverCobro(COPIA, { numero: '70000001', ...enHorario })).toMatchObject({
      status: 'approved', employee_name: 'Juan Pérez',
      service_name: 'Desayuno Personal', price: 45,
    })
  })

  it('a la persona de Sores le toca SU servicio', () => {
    expect(resolverCobro(COPIA, { numero: '70000045', ...enHorario })).toMatchObject({
      status: 'approved', service_name: 'Desayuno Sores', price: 30,
    })
  })

  /* 🚨 Marca que lo decidió la terminal: el límite diario NO se pudo
     consultar. Sin esto, un cobro local se leería como validado por central. */
  it('lo aprobado en local va marcado como tal', () => {
    expect(resolverCobro(COPIA, { numero: '70000001', ...enHorario }).local).toBe(true)
  })

  it.each([
    [{ numero: '99999', ...enHorario },                    'Número de empleado no encontrado en esta empresa'],
    [{ numero: '70000001', dia: MARTES, hora: '17:00' },   'No hay servicio disponible en este horario'],
  ])('rechaza con el mismo mensaje que la central', (entrada, motivo) => {
    expect(resolverCobro(COPIA, entrada)).toMatchObject({ status: 'rejected', reason: motivo })
  })

  // Sin copia no se aprueba nada: es lo único peor que rechazar
  it('sin copia no aprueba', () => {
    expect(resolverCobro(null, { numero: '70000001', ...enHorario }).status).toBe('rejected')
  })

  it('una copia sin servicios no aprueba por accidente', () => {
    expect(resolverCobro({ ...COPIA, servicios: [] }, { numero: '70000001', ...enHorario }).status)
      .toBe('rejected')
  })
})

/* 🚨 De esto depende QUÉ SERVICIO corre. El navegador del kiosco puede estar
   en otra zona o mal configurado; el offset sale de la copia, que lo trae de
   la unidad. Es el mismo error que persigue lib/sqlDates del lado del servidor,
   por otra puerta. */
describe('qué hora es en la unidad', () => {
  const VIERNES = 5, SABADO = 6
  // 2026-08-28T19:30:00Z = viernes 13:30 en México (UTC-6)
  const T = Date.parse('2026-08-28T19:30:00Z')

  it('corre el instante por el offset de la unidad', () => {
    expect(momentoLocal({ timezone_offset: -6 }, T)).toEqual({ dia: VIERNES, hora: '13:30' })
  })

  /* 🚨 El caso que rompe: a las 04:30 UTC en México todavía es la noche del
     día ANTERIOR. Sin correr el offset se leería sábado, y con él la franja de
     horarios del sábado — a alguien cenando el viernes. */
  it('pasada la medianoche UTC sigue siendo el día local anterior', () => {
    const t = Date.parse('2026-08-29T04:30:00Z')     // viernes 22:30 local
    expect(new Date(t).getUTCDay()).toBe(SABADO)     // lo que diría sin offset
    expect(momentoLocal({ timezone_offset: -6 }, t)).toEqual({ dia: VIERNES, hora: '22:30' })
  })

  it('la hora sale con dos dígitos, como los horarios guardados', () => {
    const madrugada = Date.parse('2026-08-28T14:05:00Z')        // 08:05 local
    expect(momentoLocal({ timezone_offset: -6 }, madrugada).hora).toBe('08:05')
  })
})

/* El cobro biométrico llega con el id: la huella ya se identificó en el
   navegador contra las plantillas que el Scanner descarga. Ese camino funciona
   sin red por sí solo, así que la copia no puede dejarlo fuera. */
describe('cobro biométrico sin red', () => {
  const enHorario = { dia: MARTES, hora: '09:30' }

  it('resuelve por id de empleado', () => {
    expect(resolverCobro(COPIA, { empleadoId: 12, ...enHorario })).toMatchObject({
      status: 'approved', employee_name: 'Ana López', service_name: 'Desayuno Sores',
    })
  })

  it('un id que no está en la copia se rechaza', () => {
    expect(resolverCobro(COPIA, { empleadoId: 999, ...enHorario }).status).toBe('rejected')
  })

  // El id manda sobre el número: es el camino del biométrico
  it('con id no se busca por número', () => {
    expect(resolverCobro(COPIA, { empleadoId: 7, numero: '70000045', ...enHorario })
      .employee_name).toBe('Juan Pérez')
  })
})

/* Las plantillas biométricas se pedían a la red EN CADA HUELLA, así que sin
   enlace el cobro biométrico no funcionaba — ni siquiera con la pestaña
   abierta y la copia al día. La huella se identifica en el navegador, pero los
   datos con los que compara venían de la central cada vez. */
describe('plantillas biométricas guardadas', () => {
  const PLANTILLAS = [{ id: 7, template: 'AAAA' }, { id: 12, template: 'BBBB' }]

  it('lo guardado se recupera para la misma unidad', () => {
    const s = almacenFalso()
    guardarPlantillas(UNIDAD, PLANTILLAS, s)
    expect(leerPlantillas(UNIDAD, s).lista).toHaveLength(2)
  })

  /* 🚨 Acotadas a la unidad, igual que la copia: identificar contra las
     plantillas de otra empresa reconocería a quien no es. */
  it('las de OTRA unidad no se usan', () => {
    const s = almacenFalso()
    guardarPlantillas(UNIDAD, PLANTILLAS, s)
    expect(leerPlantillas(99, s)).toBeNull()
  })

  it('sin nada guardado devuelve null', () => {
    expect(leerPlantillas(UNIDAD, almacenFalso())).toBeNull()
  })

  // Son pesadas: si no caben, se sigue pidiendo a la red en vez de tronar
  it('un almacén sin cuota no revienta', () => {
    const roto = { getItem: () => { throw new Error('quota') }, setItem: () => { throw new Error('quota') } }
    expect(guardarPlantillas(UNIDAD, PLANTILLAS, roto)).toBe(false)
    expect(leerPlantillas(UNIDAD, roto)).toBeNull()
  })

  // Van en su propia llave: la copia se reemplaza entera cada media hora
  it('no viajan dentro de la copia', () => {
    const s = almacenFalso()
    guardarPlantillas(UNIDAD, PLANTILLAS, s)
    expect(JSON.stringify(leer(UNIDAD, s))).not.toContain('AAAA')
  })
})

/* 🚨 Las plantillas biométricas envejecían sin que nadie lo mirara: `guardadas_en`
   se escribía y no lo leía nadie. Un kiosco semanas sin enlace seguía
   identificando contra un listado viejo —donde alguien dado de baja sigue
   cobrando— y la pantalla no daba ninguna señal. Mismo criterio que la copia:
   se avisa, no se bloquea. */
describe('antigüedad de las plantillas biométricas', () => {
  const ahora = Date.parse('2026-08-20T12:00:00Z')
  const LISTA = [{ id: 7, template: 'AAAA' }]
  const guardadasEn = (ms) => ({ client_id: UNIDAD, guardadas_en: ms, lista: LISTA })

  it('recién guardadas son frescas', () => {
    expect(antiguedadPlantillasDias(guardadasEn(ahora), ahora)).toBe(0)
    expect(plantillasFrescas(guardadasEn(ahora), ahora)).toBe(true)
  })

  // El mismo tope que la copia: dos números distintos dirían cosas distintas
  // sobre el mismo corte de enlace.
  it('usa el MISMO tope que la copia', () => {
    const justo = ahora - DIAS_FRESCA * 86_400_000
    expect(plantillasFrescas(guardadasEn(justo), ahora)).toBe(true)
    const pasado = ahora - (DIAS_FRESCA + 1) * 86_400_000
    expect(plantillasFrescas(guardadasEn(pasado), ahora)).toBe(false)
    expect(antiguedadPlantillasDias(guardadasEn(pasado), ahora)).toBe(DIAS_FRESCA + 1)
  })

  /* Lo guardado ANTES de que existiera la marca no trae `guardadas_en`. Se
     trata como infinitamente viejo, no como fresco: ante la duda, avisar. */
  it('sin marca de tiempo NO se da por fresca', () => {
    expect(antiguedadPlantillasDias({ lista: LISTA }, ahora)).toBe(Infinity)
    expect(plantillasFrescas({ lista: LISTA }, ahora)).toBe(false)
    expect(plantillasFrescas(null, ahora)).toBe(false)
    expect(plantillasFrescas({ guardadas_en: 'ayer' }, ahora)).toBe(false)
    expect(plantillasFrescas({ guardadas_en: 0 }, ahora)).toBe(false)
  })
})

/* B6b-1 (27-sep-2026): sin red, la huella intentaba descargar las plantillas
   hasta que la red se rendía — 20 s en B6b, 45 s en B5 — y se repetía cada 5 min
   durante todo el corte, con la terminal ya mostrando "Sin conexión". */
describe('de dónde salen las plantillas para identificar', () => {
  const GUARDADAS = { client_id: 3, guardadas_en: Date.now(), lista: [{ id: 37 }] }

  it('con enlace, SIEMPRE la red — aunque haya guardadas (el cobro con red no cambia)', () => {
    expect(fuenteDePlantillas({ hayEnlace: true, guardadas: GUARDADAS })).toBe('red')
    expect(fuenteDePlantillas({ hayEnlace: true, guardadas: null })).toBe('red')
  })

  it('sin enlace y con guardadas: las guardadas, sin intentar la red', () => {
    expect(fuenteDePlantillas({ hayEnlace: false, guardadas: GUARDADAS })).toBe('guardadas')
  })

  it('sin enlace y sin guardadas: ninguna — no hay contra qué identificar', () => {
    expect(fuenteDePlantillas({ hayEnlace: false, guardadas: null })).toBe('ninguna')
    expect(fuenteDePlantillas({ hayEnlace: false })).toBe('ninguna')
  })
})
