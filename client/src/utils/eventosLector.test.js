import { describe, it, expect } from 'vitest'
import {
  MAX_ANTIGUEDAD_MS, MINOR_ROSTRO, MAJOR_ACCESO,
  normalizar, claveDelEvento, esRancio, siguienteCursor, cobrablesDe, minoresDe,
  horaDelEvento, TOLERANCIA_FUTURO_MS,
  MODALIDADES, modalidadDe, pedidoAlComensal,
} from './eventosLector.js'

/* La pantalla de Configuración elige "con qué cobra" de una lista en vez de un
   número tecleado, y el kiosco le pide al comensal lo que su unidad cobra: un
   kiosco de huella que dijera "acerca tu rostro" mandaría a la gente a hacer lo
   que no funciona. */
describe('modalidad de la terminal (selector y texto al comensal)', () => {
  it('cada opción del selector se interpreta como lo que dice', () => {
    expect(MODALIDADES.map(m => [m.etiqueta, minoresDe(m.valor)])).toEqual([
      ['Rostro', [75]], ['Huella', [38]], ['Rostro y huella', [75, 38]],
    ])
  })

  it('reconoce el valor sin importar orden ni espacios', () => {
    expect(modalidadDe('38, 75')?.etiqueta).toBe('Rostro y huella')
    expect(modalidadDe('75')?.etiqueta).toBe('Rostro')
    expect(modalidadDe('38')?.etiqueta).toBe('Huella')
  })

  it('sin valor cae en rostro, igual que minoresDe', () => {
    expect(modalidadDe('')?.etiqueta).toBe('Rostro')
    expect(modalidadDe(undefined)?.etiqueta).toBe('Rostro')
  })

  it('un valor raro NO se disfraza de una opción: el selector lo conserva', () => {
    expect(modalidadDe('75,38,104')).toBeNull()
    expect(modalidadDe('104')).toBeNull()
  })

  it('el texto al comensal dice rostro, dedo o las dos según la unidad', () => {
    expect(pedidoAlComensal('75')).toMatch(/rostro/i)
    expect(pedidoAlComensal('75')).not.toMatch(/dedo/i)
    expect(pedidoAlComensal('38')).toMatch(/dedo/i)
    expect(pedidoAlComensal('38')).not.toMatch(/rostro/i)
    expect(pedidoAlComensal('75,38')).toMatch(/rostro/i)
    expect(pedidoAlComensal('75,38')).toMatch(/dedo/i)
  })

  it('un valor que no se reconoce cae en el texto que cubre las dos', () => {
    expect(pedidoAlComensal('104')).toMatch(/rostro/i)
    expect(pedidoAlComensal('104')).toMatch(/dedo/i)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EVENTOS DE LA TERMINAL EXTERNA (Hikvision por ISAPI).

   El contrato está MEDIDO contra el aparato el 19-sep-2026, y cada prueba de
   aquí corresponde a una trampa que apareció al probarlo — no a una hipótesis.
   Ver COBRO-FACIAL.md → Contrato ISAPI verificado.
───────────────────────────────────────────────────────────────────────── */

// Un evento facial tal como llega (recortado a lo que importa)
const EVENTO = {
  major: 5, minor: 75,
  time: '2026-09-19T09:58:47-06:00',
  name: 'Juan Pérez Demo',
  employeeNoString: '2',
  serialNo: 79,
  currentVerifyMode: 'faceOrFpOrCardOrPw',
}
const AHORA = Date.parse('2026-09-19T09:59:00-06:00')   // 13 s después

describe('traducir el evento al contrato', () => {
  it('saca los TRES campos que CafeteriaMS usa', () => {
    expect(normalizar(EVENTO)).toEqual({
      external_employee_id: '2',
      ocurrido_en: '2026-09-19T09:58:47-06:00',
      evento_id: 79,
    })
  })

  /* ⛔ `name` viene servido en el evento y es tentador usarlo al pintar el
     ticket. Es el que alguien tecleó en iVMS-4200; el de CafeteriaMS es el de nómina.
     Si difieren, el ticket diría un nombre y el reporte otro. */
  it('NO arrastra el nombre del aparato', () => {
    expect(Object.keys(normalizar(EVENTO))).not.toContain('name')
    expect(JSON.stringify(normalizar(EVENTO))).not.toMatch(/Juan/)
  })

  it('un evento vacío no truena', () => {
    expect(() => normalizar(null)).not.toThrow()
    expect(normalizar(null).external_employee_id).toBe('')
  })
})

/* 🚨 LA TRAMPA MÁS CARA DEL DISEÑO. El `serialNo` solo parecía la clave
   perfecta, y falla del peor modo: el contador del aparato vuelve a 1 si se
   limpia el log, se resetea de fábrica o se cambia el equipo. Como
   `UQ_purchases_request` es único POR UNIDAD Y PARA SIEMPRE, ese 79 reiniciado
   casaría con el cobro del 19-sep y la central lo devolvería como duplicado:
   HTTP 200, se ve como éxito, y nadie cobró. */
describe('clave de idempotencia', () => {
  it('lleva la FECHA dentro, no solo el consecutivo', () => {
    expect(claveDelEvento(EVENTO)).toBe('face:79:2026-09-19')
  })

  it('el mismo serialNo en otro día es OTRA clave', () => {
    const otroDia = { ...EVENTO, time: '2026-12-01T09:58:47-06:00' }
    expect(claveDelEvento(otroDia)).not.toBe(claveDelEvento(EVENTO))
  })

  // Dentro del mismo día el serialNo sí es único: dos eventos, dos claves
  it('dos eventos del mismo día no comparten clave', () => {
    expect(claveDelEvento({ ...EVENTO, serialNo: 80 })).not.toBe(claveDelEvento(EVENTO))
  })

  // El mismo evento reintentado da la MISMA clave: eso es lo que evita el doble
  it('el mismo evento siempre da la misma clave', () => {
    expect(claveDelEvento(EVENTO)).toBe(claveDelEvento({ ...EVENTO }))
  })
})

/* 🚨 Esto NO es la cola sin conexión, y se resuelven al revés: allá la comida
   se sirvió y el cobro se decidió con alguien enfrente, así que se conserva a
   toda costa. Aquí no pasó ninguna de las dos cosas. */
describe('eventos rancios', () => {
  it('uno reciente se cobra', () => {
    expect(esRancio(EVENTO, AHORA)).toBe(false)
  })

  it('uno de hace más de 2 minutos NO', () => {
    const viejo = Date.parse(EVENTO.time) + MAX_ANTIGUEDAD_MS + 1000
    expect(esRancio(EVENTO, viejo)).toBe(true)
  })

  /* Sin hora no se puede saber si la persona sigue ahí. Se descarta: cobrarle a
     quien ya se fue es peor que perder un evento raro. */
  it('sin hora legible se descarta', () => {
    expect(esRancio({ ...EVENTO, time: null }, AHORA)).toBe(true)
    expect(esRancio({ ...EVENTO, time: 'ayer' }, AHORA)).toBe(true)
  })

  /* ⚠️ Son DOS RELOJES: el del aparato y el del kiosco. Un evento en el futuro
     es desfase, no antigüedad — mismo criterio que el enfriamiento por persona,
     donde un `visto` futuro también deja pasar. */
  it('uno en el FUTURO se acepta: es desfase de reloj, no antigüedad', () => {
    const antes = Date.parse(EVENTO.time) - 60_000
    expect(esRancio(EVENTO, antes)).toBe(false)
  })
})

/* 🚨 Dos trampas medidas del contrato, juntas:
   · `beginSerialNo` es INCLUSIVO → hay que pedir último+1 o se reprocesa uno
     en cada vuelta.
   · el `serialNo` NO sigue el orden del tiempo (el 73 es de las 09:15 y el 74
     de las 09:09) → el cursor es el MÁXIMO, no el último de la lista. */
describe('cursor', () => {
  it('pide el siguiente al mayor visto', () => {
    expect(siguienteCursor([{ serialNo: 79 }])).toBe(80)
  })

  it('toma el MÁXIMO aunque no venga al final', () => {
    expect(siguienteCursor([{ serialNo: 74 }, { serialNo: 79 }, { serialNo: 73 }])).toBe(80)
  })

  // Una tanda vacía no debe retroceder el cursor ni saltarse eventos
  it('sin eventos conserva el cursor', () => {
    expect(siguienteCursor([], 158)).toBe(158)
    expect(siguienteCursor(null, 158)).toBe(158)
  })

  it('nunca retrocede', () => {
    expect(siguienteCursor([{ serialNo: 10 }], 158)).toBe(159)
  })

  it('ignora seriales basura', () => {
    expect(siguienteCursor([{ serialNo: 79 }, { serialNo: null }, {}])).toBe(80)
  })
})

describe('qué se cobra de una tanda', () => {
  const abrir   = { minor: 21, time: EVENTO.time, serialNo: 77 }   // puerta, sin empleado
  const huella  = { ...EVENTO, minor: 38, serialNo: 78 }
  const rancio  = { ...EVENTO, serialNo: 81, time: '2026-09-19T08:00:00-06:00' }

  it('solo los faciales, y ni puertas ni huellas', () => {
    const { cobrables } = cobrablesDe([abrir, huella, EVENTO], { ahora: AHORA })
    expect(cobrables).toHaveLength(1)
    expect(cobrables[0].evento_id).toBe(79)
  })

  it('el cobrable trae su clave lista', () => {
    const { cobrables } = cobrablesDe([EVENTO], { ahora: AHORA })
    expect(cobrables[0].clave).toBe('face:79:2026-09-19')
  })

  it('descarta los rancios', () => {
    const { cobrables } = cobrablesDe([rancio, EVENTO], { ahora: AHORA })
    expect(cobrables.map(c => c.evento_id)).toEqual([79])
  })

  /* Los eventos de puerta (21/22) no traen `employeeNoString`: sin identidad no
     hay a quién cobrarle, y mandar '' al servidor daría un rechazo confuso. */
  it('descarta los que vienen sin identidad', () => {
    const sinId = { ...EVENTO, serialNo: 82, employeeNoString: '' }
    const { cobrables } = cobrablesDe([sinId], { ahora: AHORA })
    expect(cobrables).toHaveLength(0)
  })

  /* 🚨 El cursor avanza sobre TODA la tanda, incluidos los descartados. Si solo
     avanzara con los cobrables, un evento rancio o de puerta se volvería a
     pedir en cada vuelta, para siempre. */
  it('el cursor avanza aunque no se cobre nada', () => {
    const { cobrables, cursor } = cobrablesDe([abrir, huella, rancio], { ahora: AHORA })
    expect(cobrables).toHaveLength(0)
    expect(cursor).toBe(82)
  })

  it('una tanda vacía no rompe nada', () => {
    expect(cobrablesDe([], { ahora: AHORA })).toEqual({ cobrables: [], cursor: 0 })
  })

  /* El `minor` es CONFIGURACIÓN por unidad, no código: la misma función sirve
     para cobrar por huella del Hikvision el día que Demo Company B homologue. */
  it('el minor se puede cambiar sin tocar esto', () => {
    const { cobrables } = cobrablesDe([huella], { ahora: AHORA, minor: 38 })
    expect(cobrables).toHaveLength(1)
    expect(MINOR_ROSTRO).toBe(75)
  })
})

/* ── Qué `minor` cuenta como cobro, que es DATO y no código ───────────────
   Sale de `client_devices.minors`. Es lo que permite que una unidad cobre por
   huella con el MISMO aparato sin desplegar nada — el caso de Demo Company B, medido el
   20-sep-2026: rostro es 75 y huella es 38 en el DS-K1T342MFWX-E1.          */
describe('minoresDe', () => {
  it('acepta uno solo, como número o como texto', () => {
    expect(minoresDe(75)).toEqual([75])
    expect(minoresDe('75')).toEqual([75])
  })

  it('acepta varios separados por coma, con espacios de sobra', () => {
    expect(minoresDe('75,38')).toEqual([75, 38])
    expect(minoresDe(' 75 , 38 ')).toEqual([75, 38])
  })

  it('sin valor asume rostro, que es el caso de hoy', () => {
    expect(minoresDe(null)).toEqual([MINOR_ROSTRO])
    expect(minoresDe('')).toEqual([MINOR_ROSTRO])
    expect(minoresDe(undefined)).toEqual([MINOR_ROSTRO])
  })

  /* 🚨 Un `minors` mal tecleado deja a la unidad SIN cobrar por aparato (con
     el respaldo por número a un clic), en vez de cobrar con un filtro que
     acepta cualquier cosa. El fallo barato es no cobrar, no cobrar de más. */
  it('lo que no es número se descarta, no se convierte en 0', () => {
    expect(minoresDe('rostro')).toEqual([])
    expect(minoresDe('75,rostro')).toEqual([75])
  })
})

describe('cobrablesDe con varios minors', () => {
  const ahora = Date.parse('2026-09-20T10:14:00-06:00')
  // `major: 5` porque el aparato SIEMPRE lo manda — el filtro ahora lo mira
  const rostro = { major: 5, minor: 75, serialNo: 10, time: '2026-09-20T10:13:30-06:00', employeeNoString: '2' }
  const huella = { major: 5, minor: 38, serialNo: 11, time: '2026-09-20T10:13:40-06:00', employeeNoString: '3' }
  const puerta = { major: 5, minor: 21, serialNo: 12, time: '2026-09-20T10:13:45-06:00' }

  it('con "75" solo cobra el rostro', () => {
    const r = cobrablesDe([rostro, huella, puerta], { ahora, minor: '75' })
    expect(r.cobrables.map(c => c.external_employee_id)).toEqual(['2'])
  })

  it('con "75,38" cobra los dos, y el mismo aparato sirve para huella', () => {
    const r = cobrablesDe([rostro, huella, puerta], { ahora, minor: '75,38' })
    expect(r.cobrables.map(c => c.external_employee_id)).toEqual(['2', '3'])
  })

  /* 🚨 El cursor avanza sobre TODA la tanda, incluida la puerta y lo que no se
     cobró: si solo avanzara con lo cobrable, esos eventos se re-pedirían en
     cada vuelta para siempre. */
  it('el cursor avanza igual, se cobre o no', () => {
    const soloRostro = cobrablesDe([rostro, huella, puerta], { ahora, minor: '75' })
    const ambos      = cobrablesDe([rostro, huella, puerta], { ahora, minor: '75,38' })
    expect(soloRostro.cursor).toBe(13)
    expect(ambos.cursor).toBe(13)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   🚨 EL `major` TAMBIÉN SE COMPRUEBA.

   El `minor` solo no es único: en el log del aparato convive un
   `major 2 / minor 38` que no tiene nada que ver con una huella. Y desde que
   `minors` es configurable, ese evento queda a UN filtro de distancia: basta
   que una unidad se configure con '75,38' — el caso de Demo Company B.
   Hoy el puente pide `major: 5` y el aparato lo respeta, así que la garantía
   vivía en el APARATO. Estas pruebas la ponen de este lado.
   Ver COBRO-FACIAL.md → `currentVerifyMode` NO dice cómo se identificó la persona.
───────────────────────────────────────────────────────────────────────── */
describe('el major, no solo el minor', () => {
  // Medido en el log del aparato: mismo minor que la huella, otro major
  const ajeno  = { ...EVENTO, major: 2, minor: 38, serialNo: 83, remoteHostAddr: '16.18.2.10' }
  const huella = { ...EVENTO, minor: 38, serialNo: 78 }

  it('el default es control de acceso', () => {
    expect(MAJOR_ACCESO).toBe(5)
  })

  it('un minor de rostro con OTRO major no se cobra', () => {
    const impostor = { ...EVENTO, major: 2, serialNo: 84 }
    expect(cobrablesDe([impostor], { ahora: AHORA }).cobrables).toHaveLength(0)
  })

  /* 🚨 El caso que importa para Demo Company B, y que la configuración por `minors`
     vuelve alcanzable sin tocar código: con la unidad cobrando por rostro Y
     huella, el `major 2 / minor 38` del log no debe colarse. */
  it('el major 2 / minor 38 no entra ni con minors = 75,38', () => {
    const { cobrables } = cobrablesDe([ajeno, huella], { ahora: AHORA, minor: '75,38' })
    expect(cobrables.map(c => c.evento_id)).toEqual([78])
  })

  /* Mismo principio que con los rancios: si el cursor no avanzara sobre lo
     descartado, ese evento se volvería a pedir en cada vuelta para siempre. */
  it('el cursor avanza sobre el descartado por major', () => {
    const { cobrables, cursor } = cobrablesDe([ajeno], { ahora: AHORA })
    expect(cobrables).toHaveLength(0)
    expect(cursor).toBe(84)
  })

  // Ante la duda no se cobra: un evento sin major no se puede clasificar
  it('un evento SIN major no se cobra', () => {
    const sinMajor = { ...EVENTO, serialNo: 85 }
    delete sinMajor.major
    expect(cobrablesDe([sinMajor], { ahora: AHORA }).cobrables).toHaveLength(0)
  })

  // Igual que el minor: es configuración de la unidad, no código
  it('el major entra por parámetro', () => {
    const { cobrables } = cobrablesDe([ajeno], { ahora: AHORA, major: 2, minor: 38 })
    expect(cobrables).toHaveLength(1)
  })
})

/* 🚨 La hora del LECTOR del evento: con ella se juzga un evento releído tras un
   F5 como se juzgó en su momento (prueba grande del 24-sep-2026). */
describe('horaDelEvento', () => {
  const ahora = Date.parse('2026-09-24T16:10:35-06:00')

  it('lee la hora del lector, con su zona', () => {
    expect(horaDelEvento({ ocurrido_en: '2026-09-24T16:09:45-06:00' }, ahora))
      .toBe(Date.parse('2026-09-24T22:09:45Z'))
  })

  it('sin hora legible usa la actual', () => {
    expect(horaDelEvento({ ocurrido_en: null }, ahora)).toBe(ahora)
    expect(horaDelEvento({ ocurrido_en: 'ayer' }, ahora)).toBe(ahora)
    expect(horaDelEvento(undefined, ahora)).toBe(ahora)
  })

  it('un poco adelantado se acepta; más de la tolerancia, no', () => {
    const dentro = new Date(ahora + TOLERANCIA_FUTURO_MS).toISOString()
    const fuera = new Date(ahora + TOLERANCIA_FUTURO_MS + 1000).toISOString()
    expect(horaDelEvento({ ocurrido_en: dentro }, ahora)).toBe(ahora + TOLERANCIA_FUTURO_MS)
    expect(horaDelEvento({ ocurrido_en: fuera }, ahora)).toBe(ahora)
  })
})

/* 🚨 El serialNo no sigue el tiempo; la espera por persona sí depende del orden:
   primero el cobro y después lo que vino detrás. */
describe('cobrablesDe ordena por hora del evento', () => {
  const ahora = Date.parse('2026-09-24T16:10:35-06:00')
  const ev = (serialNo, time, id = '5') =>
    ({ major: 5, minor: 75, serialNo, time, employeeNoString: id })

  it('aunque el serialNo llegue invertido', () => {
    const r = cobrablesDe([
      ev(1206, '2026-09-24T16:09:45-06:00'),
      ev(1190, '2026-09-24T16:09:03-06:00'),
    ], { ahora })
    expect(r.cobrables.map(c => c.evento_id)).toEqual([1190, 1206])
  })

  it('el cursor no cambia por ordenar', () => {
    const r = cobrablesDe([
      ev(1206, '2026-09-24T16:09:45-06:00'),
      ev(1190, '2026-09-24T16:09:03-06:00'),
    ], { ahora })
    expect(r.cursor).toBe(1207)
  })

  it('a la misma hora conserva el orden en que llegaron', () => {
    const r = cobrablesDe([
      ev(20, '2026-09-24T16:09:45-06:00', '5'),
      ev(21, '2026-09-24T16:09:45-06:00', '2'),
    ], { ahora })
    expect(r.cobrables.map(c => c.external_employee_id)).toEqual(['5', '2'])
  })
})
