import { describe, it, expect } from 'vitest'
import {
  ENFRIAMIENTO_MS, VENTANA_REINTENTO, GRACIA_ANUNCIO_MS,
  enfriamiento, motivoEnfriamiento, claveDeIntento, registrarCobro,
  anunciaResultado, repetidoSinRed, enfriaTrasCobro, envioDelCobro,
  inicioEnfriamiento, avisoEnfriamiento, msParaLimpiar, quitarAlVolverRed,
  enfriamientoFacial, sembrarEnfriamiento, sembrarEsperaHuella,
} from './cicloDeCobro.js'

/* ─────────────────────────────────────────────────────────────────────────
   LAS REGLAS QUE TODO COBRO COMPARTE.

   Estaban dentro de `Scanner.jsx` —930 líneas, cero pruebas— y escritas DOS
   veces: una en `handleScan` (número tecleado) y otra en el ciclo biométrico.
   El cobro por terminal externa habría sido la tercera copia.

   Aquí no hay React: por eso se pueden probar.
───────────────────────────────────────────────────────────────────────── */

/* 🚨 Solo un cobro APROBADO enfría (23-sep-2026). Enfriar un rechazo hacía que
   el evento siguiente dijera "Compra ya registrada" encima de "Límite diario
   alcanzado", de algo que no se registró. */
describe('qué resultado pone a la persona en enfriamiento', () => {
  it('un cobro aprobado enfría', () => {
    expect(enfriaTrasCobro({ status: 'approved' })).toBe(true)
  })

  it('un duplicada aprobado también: ese cobro existe', () => {
    expect(enfriaTrasCobro({ status: 'approved', duplicada: true })).toBe(true)
  })

  it('lo aprobado sin red también: se sirvió y va a la cola', () => {
    expect(enfriaTrasCobro({ status: 'approved', local: true })).toBe(true)
  })

  it('un rechazo por límite NO enfría: la central tiene que repetir su motivo', () => {
    expect(enfriaTrasCobro({ status: 'rejected', reason: 'Límite diario alcanzado (1)' })).toBe(false)
  })

  it('ningún otro rechazo ni error enfría', () => {
    expect(enfriaTrasCobro({ status: 'rejected', reason: 'Empleado inactivo' })).toBe(false)
    expect(enfriaTrasCobro({ status: 'error', reason: 'Sin conexión' })).toBe(false)
    expect(enfriaTrasCobro(undefined)).toBe(false)
    expect(enfriaTrasCobro(null)).toBe(false)
  })

  /* De punta a punta: tras un rechazo la persona NO queda en enfriamiento, así
     que el evento siguiente se consulta en vez de anunciar "Compra ya
     registrada". */
  it('tras un rechazo, el evento siguiente no cae en enfriamiento', () => {
    const vistos = {}
    const ahora = 1_000_000
    const rechazo = { status: 'rejected', reason: 'Límite diario alcanzado (1)' }
    if (enfriaTrasCobro(rechazo)) vistos[7] = ahora
    expect(enfriamiento(vistos, 7, ahora + 6_000).permitido).toBe(true)
  })
})

describe('enfriamiento por persona', () => {
  it('a quien no ha cobrado se le deja pasar', () => {
    expect(enfriamiento({}, 7).permitido).toBe(true)
    expect(enfriamiento(null, 7).permitido).toBe(true)
    expect(enfriamiento(undefined, 7).permitido).toBe(true)
  })

  it('recién cobrado: se detiene y dice cuánto falta', () => {
    const ahora = 1_000_000
    const r = enfriamiento({ 7: ahora - 20_000 }, 7, ahora)
    expect(r.permitido).toBe(false)
    expect(r.esperaSeg).toBe(40)
  })

  it('pasado el minuto vuelve a pasar', () => {
    const ahora = 1_000_000
    expect(enfriamiento({ 7: ahora - ENFRIAMIENTO_MS }, 7, ahora).permitido).toBe(true)
    expect(enfriamiento({ 7: ahora - ENFRIAMIENTO_MS - 1 }, 7, ahora).permitido).toBe(true)
  })

  it('el enfriamiento es POR PERSONA, no por terminal', () => {
    const ahora = 1_000_000
    const vistos = { 7: ahora - 1_000 }
    expect(enfriamiento(vistos, 7, ahora).permitido).toBe(false)
    expect(enfriamiento(vistos, 8, ahora).permitido).toBe(true)
  })

  /* 🚨 Encontrado al extraer la regla del Scanner. Con la resta cruda, un
     `visto` en el futuro —el reloj del kiosco se movió hacia atrás— daba
     `transcurrido` negativo, la condición `< 60_000` se cumplía igual y la
     espera salía enorme: "espera 3600 s" a alguien que no ha cobrado nada.
     Dejar pasar es lo seguro: el anti-duplicado del servidor corre contra SU
     reloj, así que un doble de verdad se sigue atrapando allá. */
  it('un visto en el FUTURO deja pasar, no bloquea una hora', () => {
    const ahora = 1_000_000
    const r = enfriamiento({ 7: ahora + 3_600_000 }, 7, ahora)
    expect(r.permitido).toBe(true)
    expect(r.esperaSeg).toBeUndefined()
  })

  // Lo que lee quien está en la fila: segundos, no milisegundos ni "60000"
  it('el motivo dice los segundos que faltan', () => {
    expect(motivoEnfriamiento(40)).toMatch(/40 s/)
    expect(motivoEnfriamiento(40)).toMatch(/ya registrada/i)
  })

  /* 🚨 Reproducido el 21-sep-2026 con el lector real: el aparato dispara ~1
     evento cada 3 s con alguien parado enfrente, así que el evento siguiente al
     cobro tapaba el comprobante VERDE con un rechazo rojo y la persona se iba
     creyendo que no cobró. `reciente` es lo que el camino del aparato consulta
     para callarse; la HUELLA no lo lee, a propósito. */
  it('los primeros segundos NO se anuncian: taparían el comprobante', () => {
    const ahora = 1_000_000
    const r = enfriamiento({ 7: ahora - 3_000 }, 7, ahora)
    expect(r.permitido).toBe(false)
    expect(r.reciente).toBe(true)
  })

  it('pasada la gracia sí se anuncia, con su espera', () => {
    const ahora = 1_000_000
    const r = enfriamiento({ 7: ahora - 6_000 }, 7, ahora)
    expect(r.permitido).toBe(false)
    expect(r.reciente).toBe(false)
    expect(r.esperaSeg).toBe(54)
  })

  it('el límite de la gracia es exacto', () => {
    const ahora = 1_000_000
    expect(enfriamiento({ 7: ahora - GRACIA_ANUNCIO_MS + 1 }, 7, ahora).reciente).toBe(true)
    expect(enfriamiento({ 7: ahora - GRACIA_ANUNCIO_MS }, 7, ahora).reciente).toBe(false)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   QUÉ SE ANUNCIA EN PANTALLA.

   🚨 En el camino del APARATO un `duplicada` solo puede ser el REPLAY de un
   evento ya anunciado: el cursor vive en memoria y un arranque en frío relee
   los últimos 2 minutos. Reproducido el 21-sep-2026 recargando la pestaña
   dentro del minuto siguiente a un cobro, sin nadie enfrente.
───────────────────────────────────────────────────────────────────────── */
describe('qué resultado se anuncia', () => {
  it('un duplicado no se anuncia; lo demás sí', () => {
    expect(anunciaResultado({ status: 'approved', duplicada: true })).toBe(false)
    expect(anunciaResultado({ status: 'approved' })).toBe(true)
    /* 🚨 Un rechazo REAL siempre se anuncia: quien está enfrente tiene que
       saber por qué no comió. */
    expect(anunciaResultado({ status: 'rejected', reason: 'Límite diario alcanzado' })).toBe(true)
    expect(anunciaResultado(null)).toBe(true)
    expect(anunciaResultado(undefined)).toBe(true)
  })
})

describe('clave del intento', () => {
  const previo = { clave: 'k-vieja', id: '100', metodo: 'employee_number', ts: 1_000_000 }

  it('sin intento previo, clave nueva', () => {
    expect(claveDeIntento(null, { id: '100', metodo: 'employee_number' })).toBeTruthy()
    expect(claveDeIntento(null, { id: '100', metodo: 'employee_number' }))
      .not.toBe(claveDeIntento(null, { id: '100', metodo: 'employee_number' }))
  })

  /* El mismo cobro reintentado dentro de la ventana conserva la clave: si la
     petición anterior SÍ había llegado, la central devuelve ese cobro en vez
     de registrar otro. */
  it('el mismo cobro dentro de la ventana REUSA la clave', () => {
    expect(claveDeIntento(previo, { id: '100', metodo: 'employee_number' }, 1_060_000))
      .toBe('k-vieja')
  })

  /* 🚨 Pasada la ventana es una COMIDA NUEVA. Reusar la clave le devolvería el
     cobro anterior y dejaría a esa persona sin comer. */
  it('pasada la ventana es un cobro nuevo, no un reintento', () => {
    const ahora = previo.ts + VENTANA_REINTENTO
    expect(claveDeIntento(previo, { id: '100', metodo: 'employee_number' }, ahora))
      .not.toBe('k-vieja')
  })

  it('otra persona no hereda la clave', () => {
    expect(claveDeIntento(previo, { id: '101', metodo: 'employee_number' }, 1_060_000))
      .not.toBe('k-vieja')
  })

  /* El mismo identificador por OTRO método es otro cobro: el 5 del lector
     externo no es el empleado 5 tecleado. */
  it('el mismo id por otro método no hereda la clave', () => {
    expect(claveDeIntento(previo, { id: '100', metodo: 'external_device' }, 1_060_000))
      .not.toBe('k-vieja')
  })

  // Reloj hacia atrás: el intento previo es reciente de verdad, se reusa
  it('con el reloj movido hacia atrás conserva la clave', () => {
    expect(claveDeIntento(previo, { id: '100', metodo: 'employee_number' }, previo.ts - 5_000))
      .toBe('k-vieja')
  })
})

describe('umbrales', () => {
  /* La ventana de reintento tiene que ser MAYOR que el enfriamiento: si no,
     la clave caducaría mientras la persona todavía no puede volver a cobrar,
     y el reintento del cajero se registraría como un cobro nuevo. */
  it('la ventana de reintento cubre el enfriamiento', () => {
    expect(VENTANA_REINTENTO).toBeGreaterThan(ENFRIAMIENTO_MS)
  })
})

/* ── EL COBRO DE PUNTA A PUNTA ────────────────────────────────────────────
   Se prueba entera con dobles, sin axios ni IndexedDB, porque recibe `enviar`
   y `cobrarSinRed` por parámetro. Es el patrón de `colaCobros.js`.        */

const aprobado = { status: 'approved', purchase_id: 12, employee_name: 'Juan' }
const sinRed = Object.assign(new Error('Network Error'), { isAxiosError: true })
const gateway = Object.assign(new Error('Request failed'), {
  isAxiosError: true, response: { status: 503, data: '<html>503</html>' },
})
const servidor = Object.assign(new Error('Request failed with status code 500'), {
  isAxiosError: true, response: { status: 500, data: { error: 'Boom' } },
})

const correr = (opts) => registrarCobro({
  id: '100', metodo: 'employee_number', clientId: 1, clave: 'k1',
  enviar: async () => aprobado,
  cobrarSinRed: async () => null,
  ahora: () => 1_000_000,
  ...opts,
})

describe('el cobro llega a la central', () => {
  it('devuelve lo que contestó la central, tal cual', async () => {
    const r = await correr({})
    expect(r.resultado).toBe(aprobado)
    expect(r.alcanzoCentral).toBe(true)
    expect(r.claveAConservar).toBe(null)
  })

  it('manda el cuerpo que espera /cobro/scan, con la clave de idempotencia', async () => {
    let cuerpo
    await correr({ enviar: async (c) => { cuerpo = c; return aprobado } })
    expect(cuerpo).toEqual({
      identifier: '100', method: 'employee_number',
      client_id: 1, client_request_id: 'k1',
    })
  })

  /* 🚨 Un rechazo de negocio llega con HTTP 200 y `status:'rejected'`: NO es un
     error, y tiene que pasar a la pantalla con su motivo intacto. Es lo que el
     empleado necesita oír ("límite diario alcanzado"). */
  it('un rechazo de negocio pasa entero y cuenta como llegar a la central', async () => {
    const rechazo = { status: 'rejected', reason: 'Límite diario alcanzado (1)' }
    const r = await correr({ enviar: async () => rechazo })
    expect(r.resultado).toBe(rechazo)
    expect(r.alcanzoCentral).toBe(true)
  })
})

describe('la central NO llegó a procesar el cobro', () => {
  it('sin red, cobra contra la copia local', async () => {
    const local = { status: 'approved', local: true, clave: 'k1' }
    const r = await correr({
      enviar: async () => { throw sinRed },
      cobrarSinRed: async () => local,
    })
    expect(r.resultado).toBe(local)
    expect(r.alcanzoCentral).toBe(false)
    expect(r.claveAConservar).toBe(null)   // ya quedó encolado
  })

  /* Un 503 de Azure ES una respuesta, así que `esFalloDeRed` da false — y aun
     así el cobro no se evaluó. Para quien está en la fila es idéntico. */
  it('un 503 de puerta de enlace también abre el camino local', async () => {
    const local = { status: 'approved', local: true }
    const r = await correr({
      enviar: async () => { throw gateway },
      cobrarSinRed: async () => local,
    })
    expect(r.resultado).toBe(local)
    expect(r.alcanzoCentral).toBe(false)
  })

  it('va al camino local con la MISMA clave y el id del empleado', async () => {
    let args
    await correr({
      metodo: 'biometric', empleadoId: '7', id: '7',
      enviar: async () => { throw sinRed },
      cobrarSinRed: async (a) => { args = a; return null },
    })
    expect(args).toEqual({
      identifier: '7', method: 'biometric', clave: 'k1', empleadoId: '7',
    })
  })

  /* 🚨 Sin copia local no se inventa un cobro. Se reporta el fallo y se
     CONSERVA la clave: el cajero vuelve a teclear y no se duplica. */
  it('sin copia local: dice lo que pasó y conserva la clave', async () => {
    const r = await correr({
      enviar: async () => { throw sinRed },
      cobrarSinRed: async () => null,
    })
    expect(r.resultado.status).toBe('error')
    expect(r.resultado.reason).toMatch(/enlace|conexión/i)
    expect(r.alcanzoCentral).toBe(false)
    expect(r.claveAConservar).toEqual({
      clave: 'k1', id: '100', metodo: 'employee_number', ts: 1_000_000,
    })
  })

  /* Si el propio camino local truena (IndexedDB muerto, copia corrupta), NO se
     puede tragar el cobro en silencio: mismo trato que no tener copia. */
  it('si el camino local truena, se reporta y se conserva la clave', async () => {
    const r = await correr({
      enviar: async () => { throw sinRed },
      cobrarSinRed: async () => { throw new Error('IndexedDB caído') },
    })
    expect(r.resultado.status).toBe('error')
    expect(r.claveAConservar).not.toBe(null)
  })
})

/* 🚨 El 500 queda FUERA del camino local a propósito: ahí el servidor sí
   atendió y su código falló. Cobrar en local taparía un defecto real y
   registraría algo que la central pudo haber rechazado por regla. */
describe('el servidor atendió y falló', () => {
  it('un 500 NO cobra en local', async () => {
    let intentoLocal = false
    const r = await correr({
      enviar: async () => { throw servidor },
      cobrarSinRed: async () => { intentoLocal = true; return { status: 'approved' } },
    })
    expect(intentoLocal).toBe(false)
    expect(r.resultado.status).toBe('error')
    expect(r.claveAConservar).toBe(null)
  })

  /* 🚨 Y muestra el MOTIVO DEL SERVIDOR, no el texto de axios. El ciclo
     biométrico caía en un `else` que pintaba `e.message` —"Request failed with
     status code 500"— mientras el camino del número ya usaba `mensajeDeFallo`.
     La misma falla se explicaba de dos formas según por dónde entró el cobro. */
  it('muestra el motivo del servidor, no "Request failed with status code 500"', async () => {
    const r = await correr({ enviar: async () => { throw servidor } })
    expect(r.resultado.reason).toBe('Boom')
    expect(r.resultado.reason).not.toMatch(/status code/i)
  })

  // Con el servidor contestando, el badge de "sin conexión" debe apagarse
  it('cuenta como que la central SÍ respondió', async () => {
    const r = await correr({ enviar: async () => { throw servidor } })
    expect(r.alcanzoCentral).toBe(true)
  })
})

/* ── Sin red, ¿esta clave ya se cobró? ──────────────────────────────────
   🚨 Tras un F5 sin red el lector relee los últimos 2 min. El camino local no
   sabía que el evento ya se había cobrado: lo aprobaba como nuevo, lo encolaba
   y lo ANUNCIABA (23-sep-2026). */
describe('repetido sin red', () => {
  const confirmado = { resultado: {
    employee_name: 'Juan', service_name: 'Desayuno', price: 150,
    timestamp: '2026-09-23T16:14:52.067Z',
  } }
  const enCola = {
    cobro: { client_request_id: 'face:834', captured_at: '2026-09-23T16:14:00.000Z' },
    local: { employee_name: 'Juan', service_name: 'Desayuno', price: 150 },
    resuelta: null,
  }

  it('una clave nueva no es repetida', () => {
    expect(repetidoSinRed({ clave: 'k' })).toBe(null)
  })

  it('confirmada por la central: contesta el cobro original, con SU hora', () => {
    const r = repetidoSinRed({ clave: 'face:834', confirmado })
    expect(r).toMatchObject({
      status: 'approved', duplicada: true, clave: 'face:834',
      timestamp: '2026-09-23T16:14:52.067Z',
    })
    expect(r.local).toBeUndefined()   // ya está en la central, no es local
  })

  it('en la cola: sigue siendo local, con la hora en que se capturó', () => {
    expect(repetidoSinRed({ clave: 'face:834', enCola })).toMatchObject({
      status: 'approved', duplicada: true, local: true,
      timestamp: '2026-09-23T16:14:00.000Z', employee_name: 'Juan',
    })
  })

  /* 🚨 Decir "ya estaba registrado" de un cobro que la central rechazó es la
     mentira que la cola existe para evitar. */
  it('en la cola pero RECHAZADO por la central: se contesta como rechazo', () => {
    const r = repetidoSinRed({
      clave: 'k', enCola: { ...enCola, resuelta: 'rechazado', motivo: 'Empleado inactivo' },
    })
    expect(r).toMatchObject({ status: 'rejected', reason: 'Empleado inactivo', duplicada: true })
  })

  // Es lo que hace que el replay del aparato se calle también sin red
  it('el Scanner NO lo anuncia', () => {
    expect(anunciaResultado(repetidoSinRed({ clave: 'k', confirmado }))).toBe(false)
    expect(anunciaResultado(repetidoSinRed({ clave: 'k', enCola }))).toBe(false)
  })
})

describe('recordar lo que la central aprobó', () => {
  it('avisa con la clave y la respuesta cuando la central aprueba', async () => {
    const vistos = []
    await correr({ alConfirmar: (c, d) => vistos.push([c, d]) })
    expect(vistos).toEqual([['k1', aprobado]])
  })

  it('también cuando la central contesta duplicada: sigue estando registrado', async () => {
    const vistos = []
    await correr({
      enviar: async () => ({ ...aprobado, duplicada: true }),
      alConfirmar: (c) => vistos.push(c),
    })
    expect(vistos).toEqual(['k1'])
  })

  // Un rechazo no se cobró: recordarlo haría que el replay dijera "ya registrado"
  it('NO avisa de un rechazo', async () => {
    const vistos = []
    await correr({
      enviar: async () => ({ status: 'rejected', reason: 'x' }),
      alConfirmar: (c) => vistos.push(c),
    })
    expect(vistos).toEqual([])
  })

  it('NO avisa de lo aprobado en LOCAL: eso todavía no lo tiene la central', async () => {
    const vistos = []
    await correr({
      enviar: async () => { throw sinRed },
      cobrarSinRed: async () => ({ status: 'approved', local: true }),
      alConfirmar: (c) => vistos.push(c),
    })
    expect(vistos).toEqual([])
  })

  it('si recordar truena, el cobro sigue su curso', async () => {
    const r = await correr({ alConfirmar: () => { throw new Error('sin cuota') } })
    expect(r.resultado).toBe(aprobado)
    expect(r.alcanzoCentral).toBe(true)
  })
})

/* 🚨 La tarjeta verde de un cobro sin red seguía diciendo "Se enviará cuando
   vuelva la red" después de subir, y si la central lo rechazaba contradecía al
   aviso rojo (24-sep-2026). */
describe('envioDelCobro — en qué quedó el cobro sin red que está en pantalla', () => {
  const local = { status: 'approved', local: true, clave: 'face:1091:2026-09-24' }

  it('un cobro en línea no tiene envío pendiente', () => {
    expect(envioDelCobro({ status: 'approved', clave: 'x' }, { x: 'subido' })).toBeNull()
    expect(envioDelCobro(null)).toBeNull()
  })

  it('sin clave no se puede casar con la cola', () => {
    expect(envioDelCobro({ ...local, clave: undefined })).toBeNull()
  })

  it('mientras la cola no lo sube, sigue pendiente', () => {
    expect(envioDelCobro(local, {})).toBe('pendiente')
    expect(envioDelCobro(local, { otra: 'subido' })).toBe('pendiente')
  })

  it('subido o rechazado, según lo que contestó la central', () => {
    expect(envioDelCobro(local, { [local.clave]: 'subido' })).toBe('subido')
    expect(envioDelCobro(local, { [local.clave]: 'rechazado' })).toBe('rechazado')
  })

  it('el replay de un cobro en cola (duplicada) sigue la misma regla', () => {
    expect(envioDelCobro({ ...local, duplicada: true }, { [local.clave]: 'subido' })).toBe('subido')
  })
})

/* 🚨 Prueba 2 del 24-sep-2026 (cobro 319): tras un F5 sin red el lector relee
   el cobro, y la espera arrancaba en el F5. Los intentos de quien seguía
   enfrente caían en la gracia de 5 s y la pantalla no decía nada. */
describe('inicioEnfriamiento — desde cuándo cuenta la espera', () => {
  const ahora = Date.parse('2026-09-24T19:08:30.000Z')

  it('un cobro nuevo cuenta desde ahora', () => {
    expect(inicioEnfriamiento({ status: 'approved', timestamp: '2026-09-24T19:08:05.000Z' }, ahora)).toBe(ahora)
  })

  it('un cobro RELEÍDO cuenta desde su hora original', () => {
    const r = { status: 'approved', duplicada: true, timestamp: '2026-09-24T19:08:05.000Z' }
    expect(inicioEnfriamiento(r, ahora)).toBe(Date.parse('2026-09-24T19:08:05.000Z'))
  })

  it('una hora futura (reloj desfasado) cae en ahora: no alarga la espera', () => {
    const r = { status: 'approved', duplicada: true, timestamp: '2026-09-24T19:09:30.000Z' }
    expect(inicioEnfriamiento(r, ahora)).toBe(ahora)
  })

  it('sin hora o con hora ilegible, cae en ahora', () => {
    expect(inicioEnfriamiento({ duplicada: true }, ahora)).toBe(ahora)
    expect(inicioEnfriamiento({ duplicada: true, timestamp: 'ayer' }, ahora)).toBe(ahora)
    expect(inicioEnfriamiento(null, ahora)).toBe(ahora)
    expect(inicioEnfriamiento(undefined, ahora)).toBe(ahora)
  })

  /* El caso de la prueba, de punta a punta: cobro a T, F5 a T+20 s, replay
     procesado a T+22 s, nuevo intento a T+25 s. */
  it('tras el F5 el siguiente intento SE ANUNCIA y dice cuánto falta de verdad', () => {
    const T = Date.parse('2026-09-24T19:08:05.000Z')
    const replay = { status: 'approved', duplicada: true, timestamp: new Date(T).toISOString() }
    const vistos = {}
    if (enfriaTrasCobro(replay)) vistos[2] = inicioEnfriamiento(replay, T + 22_000)
    const frio = enfriamiento(vistos, 2, T + 25_000)
    expect(frio.permitido).toBe(false)
    expect(frio.reciente, 'cayó en la gracia de silencio: no se anunciaría').toBe(false)
    expect(frio.esperaSeg).toBe(35)
  })

  it('un releído de hace más de un minuto no deja espera', () => {
    const T = Date.parse('2026-09-24T19:08:05.000Z')
    const replay = { status: 'approved', duplicada: true, timestamp: new Date(T).toISOString() }
    const vistos = { 2: inicioEnfriamiento(replay, T + 90_000) }
    expect(enfriamiento(vistos, 2, T + 91_000).permitido).toBe(true)
  })
})

/* 🚨 El aviso "espera 54 s" seguía en pantalla minutos después (24-sep-2026). */
describe('el aviso de espera vence', () => {
  const ahora = 1_000_000

  it('lleva el motivo de siempre y cuándo deja de valer', () => {
    const a = avisoEnfriamiento({ esperaSeg: 35 }, ahora)
    expect(a.status).toBe('rejected')
    expect(a.reason).toBe(motivoEnfriamiento(35))
    expect(a.vence).toBe(ahora + 35_000)
  })

  it('msParaLimpiar dice cuánto falta, nunca negativo', () => {
    expect(msParaLimpiar({ vence: ahora + 35_000 }, ahora)).toBe(35_000)
    expect(msParaLimpiar({ vence: ahora - 5_000 }, ahora)).toBe(0)
  })

  it('un resultado que no es aviso de espera no se limpia solo', () => {
    expect(msParaLimpiar({ status: 'approved', employee_name: 'Juan' }, ahora)).toBeNull()
    expect(msParaLimpiar({ status: 'rejected', reason: 'Límite diario alcanzado (1)' }, ahora)).toBeNull()
    expect(msParaLimpiar(null, ahora)).toBeNull()
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   ESPERA DEL COBRO POR APARATO: DOS RELOJES (24-sep-2026).

   Prueba grande: Pedro cobró con red a las 16:09:03 (purchase 329) y se quedó
   enfrente; la espera frenó sus eventos siguientes. Al 2.º F5 (~16:10:35) el
   lector releyó sus últimos 2 min: el cobro original reconstruyó la espera
   desde las 16:09:03, y un evento frenado de ~16:09:45 —juzgado contra la hora
   actual, 90 s después— pasó y se encoló. La central lo rechazó ("Compra
   duplicada"): no hubo cobro doble, pero con red sí lo habría.
───────────────────────────────────────────────────────────────────────── */
describe('enfriamientoFacial — la espera con dos relojes', () => {
  const T0 = Date.parse('2026-09-24T16:09:03-06:00')
  const s = (n) => n * 1000
  const releido = { status: 'approved', duplicada: true, timestamp: new Date(T0).toISOString() }

  it('la prueba grande: el evento frenado releído tras el F5 SIGUE frenado, y en silencio', () => {
    const F5 = T0 + s(92)
    const visto = { evento: T0, proceso: inicioEnfriamiento(releido, F5) }
    const r = enfriamientoFacial(visto, T0 + s(42), F5 + s(1))
    expect(r.permitido, 'se volvería a cobrar un evento que la espera frenó').toBe(false)
    expect(r.anuncio, 'un evento viejo no se anuncia').toBeNull()
  })

  it('con RED es la misma decisión: el evento no llega a cobrarse', () => {
    const conRed = { ...releido, timestamp: new Date(T0 + 150).toISOString() }   // hora del servidor
    const visto = { evento: T0, proceso: inicioEnfriamiento(conRed, T0 + s(90)) }
    expect(enfriamientoFacial(visto, T0 + s(40), T0 + s(91)).permitido).toBe(false)
  })

  it('la prueba 2 no cambia: tras el F5 el aviso sale al primer intento con "espera 47 s"', () => {
    const visto = { evento: T0, proceso: inicioEnfriamiento(releido, T0 + s(8)) }
    const r = enfriamientoFacial(visto, T0 + s(13), T0 + s(13))
    expect(r.permitido).toBe(false)
    expect(r.anuncio.reciente).toBe(false)
    expect(r.anuncio.esperaSeg).toBe(47)
  })

  it('en vivo, como siempre: 3 s en silencio, 30 s con aviso, 61 s pasa', () => {
    const visto = { evento: T0, proceso: T0 }
    const a3 = enfriamientoFacial(visto, T0 + s(3), T0 + s(3))
    expect(a3.permitido).toBe(false)
    expect(a3.anuncio.reciente).toBe(true)
    const a30 = enfriamientoFacial(visto, T0 + s(30), T0 + s(30))
    expect(a30.anuncio.esperaSeg).toBe(30)
    expect(enfriamientoFacial(visto, T0 + s(61), T0 + s(61)).permitido).toBe(true)
  })

  /* Tras una interrupción del lector los eventos se procesan de golpe. Hoy el
     segundo de la misma persona se frena (la central, que mira "ahora", también
     lo rechazaría); con la regla nueva TIENE que seguir igual. */
  it('recuperación tras interrupción: el segundo evento de la persona se frena, como hoy', () => {
    const A = Date.parse('2026-09-24T12:00:00-06:00')
    const procesadoA = A + s(110)
    const visto = { evento: A, proceso: procesadoA }            // cobro NUEVO: proceso = ahora
    const r = enfriamientoFacial(visto, A + s(90), procesadoA + s(1))
    expect(r.permitido).toBe(false)
    expect(r.anuncio.reciente).toBe(true)                       // en silencio
  })

  it('quien de verdad regresa 100 s después, tras un F5, sí cobra', () => {
    const visto = { evento: T0, proceso: T0 }
    expect(enfriamientoFacial(visto, T0 + s(100), T0 + s(100)).permitido).toBe(true)
  })

  it('sin espera guardada, pasa', () => {
    expect(enfriamientoFacial(undefined, T0, T0).permitido).toBe(true)
  })

  /* Con la espera reconstruida de un cobro POSTERIOR (Pedro 16:10:07, 332), la
     relectura trae eventos anteriores de la misma persona: su cobro con red de
     las 16:09:03 y los que frenó. No son comidas nuevas —ya están cobrados o
     frenados— y nadie está enfrente: se frenan SIN anunciar. */
  it('un evento anterior al cobro que fijó la espera se frena en silencio', () => {
    const E332 = Date.parse('2026-09-24T16:10:07-06:00')
    const visto = { evento: E332, proceso: E332 + s(1) }
    const F5 = E332 + s(28)
    for (const viejo of [T0, T0 + s(42)]) {
      const r = enfriamientoFacial(visto, viejo, F5)
      expect(r.permitido).toBe(false)
      expect(r.anuncio, 'un evento viejo no debe anunciarse').toBeNull()
    }
  })

  it('pero uno EN VIVO después de ese cobro sí se anuncia', () => {
    const E332 = Date.parse('2026-09-24T16:10:07-06:00')
    const visto = { evento: E332, proceso: E332 + s(1) }
    const r = enfriamientoFacial(visto, E332 + s(20), E332 + s(21))
    expect(r.anuncio.esperaSeg).toBe(40)
  })

  /* El hueco que la relectura no cubre: el cobro original ya salió de los 2 min
     que entrega el lector, un evento frenado no. Sin nada guardado pasa; con la
     espera reconstruida (sembrarEnfriamiento), no. */
  it('cobro original fuera de la relectura: pasa sin memoria, se frena con la reconstruida', () => {
    const F5 = T0 + s(125)
    expect(enfriamientoFacial(undefined, T0 + s(40), F5).permitido).toBe(true)
    const vistos = sembrarEnfriamiento({
      clientId: 129, ahora: F5,
      confirmados: [{
        client_id: 129, clave: 'face:1190:2026-09-24', en: T0 + 300,
        identificador: '5', metodo: 'external_device',
        ocurrido_en: new Date(T0).toISOString(),
        resultado: { timestamp: new Date(T0 + 150).toISOString() },
      }],
    })
    const r = enfriamientoFacial(vistos['5'], T0 + s(40), F5)
    expect(r.permitido).toBe(false)
    expect(r.anuncio).toBeNull()
  })
})

describe('sembrarEnfriamiento — la espera reconstruida con lo guardado', () => {
  const T = Date.parse('2026-09-24T16:10:07-06:00')
  const ahora = T + 30_000
  const enCola = (extra = {}) => ({
    cobro: { identifier: '5', method: 'external_device', client_id: 129,
             client_request_id: 'face:1212:2026-09-24', captured_at: new Date(T + 1500).toISOString() },
    local: { ocurrido_en: new Date(T).toISOString() },
    resuelta: null,
    ...extra,
  })

  it('un pendiente de la cola: evento = hora del lector, proceso = hora de captura', () => {
    expect(sembrarEnfriamiento({ cola: [enCola()], clientId: 129, ahora }))
      .toEqual({ 5: { evento: T, proceso: T + 1500 } })
  })

  it('lo rechazado, de otro método o de otra unidad no cuenta', () => {
    const cola = [
      enCola({ resuelta: 'rechazado' }),
      enCola({ cobro: { ...enCola().cobro, method: 'employee_number' } }),
      enCola({ cobro: { ...enCola().cobro, client_id: 130 } }),
    ]
    expect(sembrarEnfriamiento({ cola, clientId: 129, ahora })).toEqual({})
  })

  it('lo guardado antes del cambio (sin a quién) se ignora', () => {
    const viejo = { client_id: 129, clave: 'k', en: T, resultado: { timestamp: new Date(T).toISOString() } }
    expect(sembrarEnfriamiento({ confirmados: [viejo], clientId: 129, ahora })).toEqual({})
  })

  it('sin hora del lector, usa la de captura para los dos relojes', () => {
    const c = enCola({ local: {} })
    expect(sembrarEnfriamiento({ cola: [c], clientId: 129, ahora })['5'])
      .toEqual({ evento: T + 1500, proceso: T + 1500 })
  })

  it('una hora de proceso en el futuro se acota a ahora', () => {
    const futuro = enCola({ cobro: { ...enCola().cobro, captured_at: new Date(ahora + 60_000).toISOString() } })
    expect(sembrarEnfriamiento({ cola: [futuro], clientId: 129, ahora })['5'].proceso).toBe(ahora)
  })

  it('por persona se queda lo más reciente; personas distintas no se mezclan', () => {
    const otra = enCola({
      cobro: { ...enCola().cobro, identifier: '2', captured_at: new Date(T + 9000).toISOString() },
      local: { ocurrido_en: new Date(T + 8000).toISOString() },
    })
    const confirmado = {
      client_id: 129, clave: 'x', en: T - 5000, identificador: '5', metodo: 'external_device',
      ocurrido_en: new Date(T - 60_000).toISOString(),
      resultado: { timestamp: new Date(T - 59_000).toISOString() },
    }
    const v = sembrarEnfriamiento({ cola: [enCola(), otra], confirmados: [confirmado], clientId: 129, ahora })
    expect(v['5']).toEqual({ evento: T, proceso: T + 1500 })
    expect(v['2']).toEqual({ evento: T + 8000, proceso: T + 9000 })
  })

  it('sin nada guardado, espera vacía', () => {
    expect(sembrarEnfriamiento({ clientId: 129, ahora })).toEqual({})
    expect(sembrarEnfriamiento()).toEqual({})
  })
})

/* La hora del lector viaja hasta la cola y la memoria, NO a la central. */
describe('registrarCobro reenvía la hora del evento', () => {
  const ocurridoEn = '2026-09-24T22:09:45.000Z'

  it('al camino local', async () => {
    let args
    await correr({
      metodo: 'external_device', id: '5', ocurridoEn,
      enviar: async () => { throw sinRed },
      cobrarSinRed: async (a) => { args = a; return null },
    })
    expect(args.ocurridoEn).toBe(ocurridoEn)
  })

  it('a quien recuerda lo confirmado, con a quién y cómo', async () => {
    const vistos = []
    await correr({ metodo: 'external_device', id: '5', ocurridoEn,
                   alConfirmar: (c, d, o) => vistos.push(o) })
    expect(vistos).toEqual([{ id: '5', metodo: 'external_device', ocurridoEn }])
  })

  it('y NO la manda a la central', async () => {
    let cuerpo
    await correr({ metodo: 'external_device', id: '5', ocurridoEn,
                   enviar: async (b) => { cuerpo = b; return aprobado } })
    expect(Object.keys(cuerpo).sort()).toEqual(['client_id', 'client_request_id', 'identifier', 'method'])
  })
})

/* El aviso "Sin conexión con la central" de la huella se quedaba con la red ya
   de vuelta (28-sep-2026). Se quita solo en la transición caída → de vuelta. */
describe('quitarAlVolverRed', () => {
  const sinRed = { status: 'error', sinRed: true, reason: 'Sin conexión con la central. Revisa el enlace de la unidad.' }

  it('quita el aviso sin red cuando el enlace pasa de caído a de vuelta', () => {
    expect(quitarAlVolverRed(false, true, sinRed)).toBe(true)
  })

  /* 🚨 El sondeo corre cada 20 s: el aviso puede salir con el enlace todavía
     marcado como bueno. Con "hay enlace" a secas se borraría sin leerse. */
  it('NO lo quita si el enlace no cambió, ni al caerse', () => {
    expect(quitarAlVolverRed(true, true, sinRed)).toBe(false)
    expect(quitarAlVolverRed(false, false, sinRed)).toBe(false)
    expect(quitarAlVolverRed(true, false, sinRed)).toBe(false)
  })

  it('nunca quita un cobro, un rechazo ni otro error', () => {
    for (const r of [
      { status: 'approved', employee_name: 'Juan' },
      { status: 'approved', local: true, employee_name: 'Juan' },
      { status: 'rejected', reason: 'Límite diario alcanzado (1)' },
      { status: 'error', reason: 'El comparador de huellas no se pudo cargar.' },
      null,
    ]) expect(quitarAlVolverRed(false, true, r), JSON.stringify(r)).toBe(false)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LA ESPERA DE LA HUELLA SOBREVIVE AL F5 (29-sep-2026).

   Tras recargar sin red, la misma persona cobraba otra vez en local dentro del
   minuto y la central lo rechazaba al subir (P8, 28-sep, fila 384).
   🚨 Función APARTE de sembrarEnfriamiento: la del aparato no se tocó, y el
   último bloque fija que cada una ignore los cobros de la otra.
───────────────────────────────────────────────────────────────────────── */
describe('sembrarEsperaHuella — la espera de la huella reconstruida', () => {
  const T = Date.parse('2026-09-29T10:00:00-06:00')
  const ahora = T + 30_000
  const enCola = (extra = {}, cobro = {}) => ({
    cobro: { identifier: '38', method: 'biometric', client_id: 3,
             client_request_id: 'k-cola', captured_at: new Date(T).toISOString(), ...cobro },
    resuelta: null,
    ...extra,
  })
  const confirmado = (extra = {}) => ({
    client_id: 3, clave: 'k-conf', en: T + 900, identificador: '38', metodo: 'biometric',
    resultado: { status: 'approved', timestamp: new Date(T + 500).toISOString() },
    ...extra,
  })

  it('un pendiente de la cola: la hora de captura', () => {
    expect(sembrarEsperaHuella({ cola: [enCola()], clientId: 3, ahora })).toEqual({ 38: T })
  })

  it('un confirmado por la central: la hora del servidor', () => {
    expect(sembrarEsperaHuella({ confirmados: [confirmado()], clientId: 3, ahora })).toEqual({ 38: T + 500 })
  })

  it('un confirmado sin hora legible usa cuándo se recordó', () => {
    const k = confirmado({ resultado: { status: 'approved' } })
    expect(sembrarEsperaHuella({ confirmados: [k], clientId: 3, ahora })).toEqual({ 38: T + 900 })
  })

  it('se queda con el cobro MÁS reciente de cada persona', () => {
    const v = sembrarEsperaHuella({
      cola: [enCola({}, { captured_at: new Date(T + 2000).toISOString() })],
      confirmados: [confirmado()], clientId: 3, ahora,
    })
    expect(v).toEqual({ 38: T + 2000 })
  })

  it('una hora en el futuro no alarga la espera', () => {
    const futuro = enCola({}, { captured_at: new Date(ahora + 3_600_000).toISOString() })
    expect(sembrarEsperaHuella({ cola: [futuro], clientId: 3, ahora })).toEqual({ 38: ahora })
  })

  it('no cuenta los rechazados de la cola ni lo que la central no aprobó', () => {
    const v = sembrarEsperaHuella({
      cola: [enCola({ resuelta: { motivo: 'Compra duplicada' } })],
      confirmados: [confirmado({ resultado: { status: 'rejected', timestamp: new Date(T).toISOString() } })],
      clientId: 3, ahora,
    })
    expect(v).toEqual({})
  })

  it('no cuenta lo de otra unidad', () => {
    const v = sembrarEsperaHuella({
      cola: [enCola({}, { client_id: 129 })], confirmados: [confirmado({ client_id: 129 })],
      clientId: 3, ahora,
    })
    expect(v).toEqual({})
  })

  it('sin nada guardado, o con basura, la espera arranca vacía (como antes)', () => {
    expect(sembrarEsperaHuella()).toEqual({})
    expect(sembrarEsperaHuella({ cola: [null, {}], confirmados: [null], clientId: 3, ahora })).toEqual({})
  })

  it('con la espera sembrada, el mismo empleado queda frenado tras el F5', () => {
    const v = sembrarEsperaHuella({ confirmados: [confirmado()], clientId: 3, ahora })
    const r = enfriamiento(v, 38, ahora)
    expect(r.permitido).toBe(false)
    expect(r.esperaSeg).toBe(31)   // cobró en T+0.5 s: faltan 30.5 s
    expect(enfriamiento(v, 38, T + 500 + ENFRIAMIENTO_MS).permitido).toBe(true)
  })

  describe('🚨 separación de los dos métodos: ninguno frena al otro', () => {
    const facialCola = { cobro: { identifier: '5', method: 'external_device', client_id: 3,
      client_request_id: 'face:1:2026-09-29', captured_at: new Date(T).toISOString() },
      local: { ocurrido_en: new Date(T).toISOString() }, resuelta: null }
    const facialConf = { client_id: 3, clave: 'face:2:2026-09-29', en: T, identificador: '5',
      metodo: 'external_device', ocurrido_en: new Date(T).toISOString(),
      resultado: { timestamp: new Date(T).toISOString() } }

    it('la semilla de la huella ignora los cobros del aparato', () => {
      expect(sembrarEsperaHuella({ cola: [facialCola], confirmados: [facialConf], clientId: 3, ahora })).toEqual({})
    })

    it('la semilla del aparato sigue ignorando los de la huella', () => {
      expect(sembrarEnfriamiento({ cola: [enCola()], confirmados: [confirmado()], clientId: 3, ahora })).toEqual({})
    })

    it('mezclados, cada una se queda solo con lo suyo', () => {
      const cola = [enCola(), facialCola], confirmados = [confirmado(), facialConf]
      expect(sembrarEsperaHuella({ cola, confirmados, clientId: 3, ahora })).toEqual({ 38: T + 500 })
      expect(Object.keys(sembrarEnfriamiento({ cola, confirmados, clientId: 3, ahora }))).toEqual(['5'])
    })
  })
})
