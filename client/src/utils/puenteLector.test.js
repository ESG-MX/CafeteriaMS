import { describe, it, expect } from 'vitest'
import {
  LECTOR, MENSAJE_LECTOR, estadoDelLector, lectorListo, rutaEventos, URL_PUENTE,
  respaldoTecleado, aparatoAUsar, estadoDeFallo, TOLERANCIA_FALLOS,
} from './puenteLector'

/* 🚨 Por qué existe este archivo: los cuatro fallos de la cadena kiosco →
   puente → aparato mandan a revisar MÁQUINAS DISTINTAS. Confundirlos cuesta
   una tarde de diagnóstico en el lugar equivocado — ya pasó con `nbisNoCargo`
   y con el 502 de Azure. */
describe('en qué estado está la cadena kiosco → puente → aparato', () => {
  it('sin aparato dado de alta en CafeteriaMS: no se culpa al puente', () => {
    expect(estadoDelLector({ hayAparato: false, puenteRespondio: true, dispositivoOk: true }))
      .toBe(LECTOR.sinConfig)
  })

  /* 🚨 El orden de las preguntas ES la regla. Con el puente caído Y sin
     aparato configurado, lo accionable es darlo de alta en CafeteriaMS; anunciar "el
     puente no responde" mandaría a revisar una máquina que puede estar bien. */
  it('sin aparato gana sobre el puente caído', () => {
    expect(estadoDelLector({ hayAparato: false, puenteRespondio: false }))
      .toBe(LECTOR.sinConfig)
  })

  it('el puente no corre en esta máquina', () => {
    expect(estadoDelLector({ hayAparato: true, puenteRespondio: false }))
      .toBe(LECTOR.sinPuente)
  })

  /* El puente SÍ llegó al aparato y este lo rechazó: es el caso de que el
     cliente cambiara la contraseña del lector, y se arregla en CafeteriaMS, no yendo a
     la máquina. Por eso no puede confundirse con "no lo alcanza". */
  it('credenciales rechazadas se distingue de lector inalcanzable', () => {
    expect(estadoDelLector({ hayAparato: true, puenteRespondio: true, dispositivoOk: false, motivo: 'auth' }))
      .toBe(LECTOR.credencial)
    expect(estadoDelLector({ hayAparato: true, puenteRespondio: true, dispositivoOk: false, motivo: 'inalcanzable' }))
      .toBe(LECTOR.sinLector)
  })

  it('sin motivo conocido se asume que no alcanza al lector', () => {
    expect(estadoDelLector({ hayAparato: true, puenteRespondio: true, dispositivoOk: false }))
      .toBe(LECTOR.sinLector)
  })

  it('todo en orden', () => {
    expect(estadoDelLector({ hayAparato: true, puenteRespondio: true, dispositivoOk: true }))
      .toBe(LECTOR.listo)
  })

  it('sin argumentos no truena y reporta que falta configurar', () => {
    expect(estadoDelLector()).toBe(LECTOR.sinConfig)
  })
})

describe('solo `listo` cobra', () => {
  /* Se deriva de LECTOR en vez de listarlos a mano: un estado nuevo que se
     olvide aquí quedaría "cobrando" sin que nada falle. */
  it('cualquier otro estado manda al respaldo', () => {
    expect(lectorListo(LECTOR.listo)).toBe(true)
    for (const e of Object.values(LECTOR).filter(e => e !== LECTOR.listo))
      expect(lectorListo(e)).toBe(false)
  })
})

/* Un estado sin mensaje dejaría la pantalla muda justo cuando hay que decir
   algo. El build no lo detectaría. */
describe('cada estado tiene su mensaje', () => {
  it('no falta ninguno y ninguno se repite', () => {
    const estados = Object.values(LECTOR)
    for (const e of estados) expect(MENSAJE_LECTOR[e]).toBeTruthy()
    expect(new Set(Object.values(MENSAJE_LECTOR)).size).toBe(estados.length)
  })

  /* Los tres fallos que se arreglan en un lugar concreto tienen que NOMBRARLO,
     o el mensaje no le sirve a quien está parado enfrente. */
  it('los mensajes dicen dónde está el problema', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinPuente]).toMatch(/máquina|corriendo/i)
    expect(MENSAJE_LECTOR[LECTOR.credencial]).toMatch(/contraseña|credencial/i)
    expect(MENSAJE_LECTOR[LECTOR.sinConfig]).toMatch(/configurado/i)
  })

  /* 🚨 La distinción que costó una sesión de pruebas. Son DOS servidores: la
     central por internet y el puente en esta máquina. Cuando falló el de CafeteriaMS
     —el servidor sin reiniciar tras agregar la ruta— la pantalla decía "puente
     no conectado" y mandaba a revisar un proceso que corría perfectamente. */
  it('🚨 el fallo de la CENTRAL no se anuncia como fallo del PUENTE', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinDatos]).toMatch(/CafeteriaMS|central/i)
    expect(MENSAJE_LECTOR[LECTOR.sinDatos]).not.toMatch(/puente/i)
    expect(MENSAJE_LECTOR[LECTOR.sinPuente]).not.toMatch(/CafeteriaMS|central/i)
  })
})

describe('la ruta de eventos', () => {
  it('pide desde el cursor que le den', () => {
    expect(rutaEventos(165)).toBe('/eventos?desde=165')
  })

  /* 🚨 LA prueba de este bloque. Devolvía la URL COMPLETA y quien la usa ya
     antepone el origen, así que salía
     `http://127.0.0.1:9123http://127.0.0.1:9123/eventos?desde=1`.
     `fetch` truena con eso ANTES de tocar la red: no aparece en la pestaña
     Network, no da error de CORS, y el síntoma es "el puente no responde"
     mientras `/config` contesta 200 al lado. Nada lo delataba. */
  it('🚨 es una RUTA, no una URL: el origen lo pone quien la pide', () => {
    expect(rutaEventos(1)).toMatch(/^\//)
    expect(rutaEventos(1)).not.toMatch(/https?:/)
    expect(rutaEventos(1)).not.toContain('127.0.0.1')
  })

  /* `beginSerialNo` no acepta 0 en el aparato (`@min` es 1), y un cursor
     inválido no puede convertirse en una petición que el lector rechaza. */
  it('nunca pide por debajo de 1', () => {
    expect(rutaEventos(0)).toContain('desde=1')
    expect(rutaEventos(-5)).toContain('desde=1')
    expect(rutaEventos(undefined)).toContain('desde=1')
  })

  /* 🚨 Solo 127.0.0.1: el puente escucha ahí y nada más. Una URL con el nombre
     de la máquina o con 0.0.0.0 significaría que el lector quedó al alcance de
     cualquiera en la red de la unidad. */
  it('apunta al propio equipo', () => {
    expect(URL_PUENTE).toBe('http://127.0.0.1:9123')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL RESPALDO TECLEADO, DENTRO DE LA MISMA PANTALLA.

   🚨 Antes el respaldo era OTRA PESTAÑA y hacía falta saltar a ella —a mano o
   solo—. El salto automático es de IDA: no vuelve cuando el lector se
   recupera, así que la terminal se quedaba tecleando con el aparato ya sano y
   nadie enfrente para notarlo. En una sola página eso no puede pasar.
   Ver COBRO-FACIAL.md → El respaldo tecleado vive en la MISMA página.
───────────────────────────────────────────────────────────────────────── */
describe('cuándo se ofrece teclear el número', () => {
  const con = (estado, hayRespaldo = true) => respaldoTecleado({ estado, hayRespaldo })

  /* Teclear es el caso EXCEPCIONAL: con el lector trabajando no se invita a
     hacerlo, pero queda alcanzable — alguien sin enrolar sigue necesitando comer. */
  it('con el lector listo el campo también está abierto', () => {
    expect(con(LECTOR.listo)).toBe('abierto')
  })

  /* 🚨 Lo contrario es el fallo caro: si el lector no registra y el campo no
     está a la vista, la fila se detiene aunque el cobro por número funcione. */
  it.each([
    [LECTOR.sinPuente], [LECTOR.sinLector], [LECTOR.credencial],
    [LECTOR.sinConfig], [LECTOR.sinDatos], [LECTOR.sinClave],
  ])('con el lector en %s el campo ya está abierto', (estado) => {
    expect(con(estado)).toBe('abierto')
  })

  // Regla de la casa: null = todavía no se sabe, no se pinta nada
  it('mientras se comprueba no se ofrece nada', () => {
    expect(con(null)).toBe('oculto')
    expect(con(undefined)).toBe('oculto')
  })

  /* Sin el número habilitado en la unidad no hay nada que ofrecer: el panel
     dice que no hay a dónde caer, que es otro mensaje. */
  it('sin número habilitado no se ofrece, ni siquiera roto', () => {
    expect(con(LECTOR.sinPuente, false)).toBe('oculto')
    expect(con(LECTOR.listo, false)).toBe('oculto')
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   CON QUÉ APARATO TRABAJA EL KIOSCO CUANDO CafeteriaMS NO CONTESTA.

   🚨 El caso: recargar la pestaña durante un corte. La contraseña del lector
   vive solo en memoria, así que un F5 sin enlace la perdía y el facial quedaba
   muerto TODO el corte mientras el aparato seguía aprobando gente. Reproducido
   el 21 y 22-sep-2026 con un DS-K1T342MFWX-E1 real.

   La salida no es guardar esa contraseña en disco —es la cuenta `admin` del
   aparato— sino que el PUENTE ya la tiene y un F5 no lo toca.
───────────────────────────────────────────────────────────────────────── */
describe('con qué aparato trabaja el kiosco', () => {
  const DE_CMS = { tipo: 'hikvision-isapi', ip: '10.77.0.10', puerto: 80, usuario: 'admin', clave: 's3cr3t', minors: '75' }
  const DE_COPIA = { tipo: 'hikvision-isapi', ip: '10.77.0.10', puerto: 80, usuario: 'admin', minors: '75' }

  it('con enlace manda CafeteriaMS, que es el único que trae la contraseña', () => {
    const r = aparatoAUsar({ deCMS: DE_CMS, deCopia: DE_COPIA, respondioCMS: true })
    expect(r.aparato).toBe(DE_CMS)
    expect(r.provisional).toBe(false)
  })

  /* 🚨 El caso que este cambio existe para resolver. */
  it('sin enlace se usa el de la copia, marcado como provisional', () => {
    const r = aparatoAUsar({ deCMS: null, deCopia: DE_COPIA, respondioCMS: false })
    expect(r.aparato).toMatchObject({ ip: '10.77.0.10', usuario: 'admin', minors: '75' })
    expect(r.provisional, 'sin esta marca el kiosco nunca vuelve a pedirle el aparato a CafeteriaMS').toBe(true)
  })

  /* ⛔ La copia NUNCA trae la contraseña. Si un día la trajera, esto impide que
     el kiosco crea que puede configurar el puente con ella — y que esa clave
     acabe en el disco por la puerta de atrás. */
  it('el aparato provisional jamás lleva contraseña', () => {
    const { aparato } = aparatoAUsar({ deCMS: null, deCopia: { ...DE_COPIA, clave: 'no-deberia-estar' } })
    expect(aparato.clave).toBeUndefined()
  })

  /* 🚨 `minors` dice QUÉ evento del aparato cuenta como cobro. Sin él se caería
     al default 75 (rostro) y una unidad que cobra por huella con el mismo
     equipo —'38', el caso de Demo Company B— dejaría de cobrar sin que nada lo avise.
     Antes que adivinar: sin respaldo, y el número tecleado a un clic. */
  it.each([
    ['sin minors', { ip: '10.77.0.10', usuario: 'admin' }],
    ['sin ip', { usuario: 'admin', minors: '75' }],
    ['sin usuario', { ip: '10.77.0.10', minors: '75' }],
  ])('una copia %s no sirve de respaldo', (_, copia) => {
    expect(aparatoAUsar({ deCMS: null, deCopia: copia }).aparato).toBeNull()
  })

  /* 🚨 Dar de baja el lector en Configuración tiene que APAGAR el cobro por
     rostro. Sin esto, el kiosco seguiría cobrando con el aparato de su copia
     hasta el siguiente refresco —media hora— y reintentando para siempre. El
     respaldo es para cuando NO se sabe, no para contradecir lo que se sabe. */
  it('🚨 si CafeteriaMS contesta que ya no hay aparato, el respaldo NO aplica', () => {
    const r = aparatoAUsar({ deCMS: null, deCopia: DE_COPIA, respondioCMS: true })
    expect(r.aparato).toBeNull()
    expect(r.provisional, 'quedaría reintentando contra una unidad sin lector').toBe(false)
  })

  it('sin CafeteriaMS y sin copia no hay aparato, y no truena', () => {
    expect(aparatoAUsar({ deCMS: null, deCopia: null }).aparato).toBeNull()
    expect(aparatoAUsar().aparato).toBeNull()
  })

  /* Sin aparato el estado es `sinConfig` ("esta unidad no tiene lector"), que
     manda a darlo de alta en CafeteriaMS. Con el enlace caído eso es mentira, y por eso
     el hook distingue: ver LECTOR.sinDatos y LECTOR.sinClave. */
  it('el estado de "no hay aparato" sigue mandando a CafeteriaMS, no al puente', () => {
    expect(estadoDelLector({ hayAparato: false, puenteRespondio: true, dispositivoOk: true }))
      .toBe(LECTOR.sinConfig)
  })
})

/* El único estado del que el kiosco NO puede salir solo: hay que esperar el
   enlace. Por eso su mensaje tiene que decir cuál es la salida. */
describe('sin enlace y con el puente sin lector', () => {
  it('el mensaje dice cuál es la salida: que vuelva la red', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinClave]).toMatch(/vuelva la red/i)
  })

  /* El lector sigue poniendo luz verde: quien lo lea tiene que saber que ahora
     mismo no se registra nada. */
  it('dice que el cobro por la terminal está detenido', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinClave]).toMatch(/detenido/i)
  })

  /* 🚨 Decía "cobra por número" y en Demo Company D —solo external_device— salía encima
     de "esta unidad no tiene otro método de cobro habilitado" (23-sep-2026). Si
     hay número, el panel ya abre el respaldo solo (respaldoTecleado). */
  it('NO promete el cobro por número: eso lo decide el panel según la unidad', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinClave]).not.toMatch(/número/i)
    expect(respaldoTecleado({ estado: LECTOR.sinClave, hayRespaldo: true })).toBe('abierto')
    expect(respaldoTecleado({ estado: LECTOR.sinClave, hayRespaldo: false })).toBe('oculto')
  })

  it('y no manda a revisar una máquina que está bien', () => {
    expect(MENSAJE_LECTOR[LECTOR.sinClave]).not.toMatch(/contraseña del aparato|credencial/i)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   QUÉ FALLÓ, SEGÚN LO QUE RESPONDIÓ EL PUENTE.

   🚨 El caso real (22-sep-2026, en pruebas): `GET 127.0.0.1:9123/eventos?desde=662`
   devolvió 502 durante un arranque en frío. El puente estaba corriendo —él
   fue quien contestó el 502— y la pantalla anunció "Puente del lector no
   conectado", mandando a revisar un proceso perfecto. El código HTTP ya venía
   en el error y no se miraba.
───────────────────────────────────────────────────────────────────────── */
describe('qué falló, según el código del puente', () => {
  /* 🚨 LA prueba de este bloque. */
  it('🚨 un 502 es el LECTOR, no el puente', () => {
    expect(estadoDeFallo(502)).toBe(LECTOR.sinLector)
    expect(estadoDeFallo(502), 'manda a revisar la máquina del kiosco teniendo el problema en el aparato')
      .not.toBe(LECTOR.sinPuente)
  })

  /* El puente llegó al aparato y el aparato lo rechazó: se arregla en
     Configuración, no yendo a la máquina ni revisando la red. */
  it('un 401 es la contraseña del aparato', () => {
    expect(estadoDeFallo(401)).toBe(LECTOR.credencial)
  })

  /* Sin respuesta no hay código: es el único caso en que el puente de verdad
     no está corriendo, y es el que conserva el mensaje original. */
  it('sin código, el puente no corre', () => {
    expect(estadoDeFallo(undefined)).toBe(LECTOR.sinPuente)
    expect(estadoDeFallo()).toBe(LECTOR.sinPuente)
  })

  // Se conserva tal cual estaba: se cura solo al ciclo siguiente.
  it('un 409 sigue siendo lector, como antes', () => {
    expect(estadoDeFallo(409)).toBe(LECTOR.sinLector)
  })

  /* El puente responde pero no nos habla: origen no permitido, o una versión
     vieja sin la ruta. Las dos se arreglan en esta máquina. */
  it.each([[403], [404]])('un %i es cosa de esta máquina', (http) => {
    expect(estadoDeFallo(http)).toBe(LECTOR.sinPuente)
  })

  /* 🚨 Un fallo NUNCA puede dejar el lector como listo: seguiría sondeando y
     sin ofrecer el respaldo tecleado, con el aparato muerto. */
  it('ningún fallo deja el lector en listo', () => {
    for (const http of [undefined, 400, 401, 403, 404, 409, 500, 502, 503])
      expect(estadoDeFallo(http)).not.toBe(LECTOR.listo)
  })
})

/* Un tropiezo aislado no se anuncia. El número vive aquí —y no en el hook—
   para que la política sea visible y no un literal perdido en la plomería. */
describe('cuántos fallos seguidos hacen falta para anunciar', () => {
  it('al menos dos: uno solo es el tropiezo del arranque en frío', () => {
    expect(TOLERANCIA_FALLOS).toBeGreaterThanOrEqual(2)
  })

  /* ⛔ Con facial nadie mira el kiosco: tolerar de más tapa un lector muerto
     durante todo un servicio. */
  it('y no tantos como para tapar un lector muerto', () => {
    expect(TOLERANCIA_FALLOS).toBeLessThanOrEqual(3)
  })
})
