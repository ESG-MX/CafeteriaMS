import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
// fileURLToPath y no .pathname: la ruta del proyecto tiene espacios.
import { fileURLToPath } from 'node:url'
import { metodoInicial, requiereAparato, metodoConRespaldo, pestanasVisibles, metodosOfrecidos } from './metodosCobro.js'

/* ─────────────────────────────────────────────────────────────────────────
   EN QUÉ PESTAÑA AMANECE EL KIOSCO.

   El caso que obligó a escribir esto: Demo Company D cobra por rostro y va a encender
   el número de empleado como RESPALDO manual. Con la regla vieja
   (`lista[0].key`, el orden de ALL_METHODS) la terminal amanecía en la pestaña
   de teclear — y en un kiosco que nadie toca, ahí se quedaba todo el día.
───────────────────────────────────────────────────────────────────────── */

const NUM    = { key: 'employee_number' }
const HUELLA = { key: 'biometric' }
const FACIAL = { key: 'external_device' }

describe('método inicial', () => {
  it('con un solo método, ese', () => {
    expect(metodoInicial([NUM])).toBe('employee_number')
    expect(metodoInicial([FACIAL])).toBe('external_device')
  })

  /* 🚨 EL CASO DE Demo Company D. El número va primero en ALL_METHODS, así que la regla
     vieja lo elegía y el lector facial quedaba mirando a nadie. */
  it('con facial + número de respaldo, gana el FACIAL', () => {
    expect(metodoInicial([NUM, FACIAL])).toBe('external_device')
  })

  it('con huella + número de respaldo, gana la HUELLA', () => {
    expect(metodoInicial([NUM, HUELLA])).toBe('biometric')
  })

  /* Dentro del grupo con aparato manda el orden de la lista: si una unidad
     tuviera los dos, decide ALL_METHODS y no esta función. */
  it('entre dos aparatos respeta el orden de la lista', () => {
    expect(metodoInicial([NUM, HUELLA, FACIAL])).toBe('biometric')
    expect(metodoInicial([NUM, FACIAL, HUELLA])).toBe('external_device')
  })

  // Sin métodos habilitados la pantalla ya avisa; aquí no se inventa uno
  it('sin métodos no elige nada', () => {
    expect(metodoInicial([])).toBe(null)
    expect(metodoInicial(null)).toBe(null)
    expect(metodoInicial(undefined)).toBe(null)
  })

  /* La copia local puede traer la lista con huecos si se guardó a medias; no
     debe tumbar el arranque del kiosco, que es justo cuando no hay red. */
  it('tolera huecos en la lista', () => {
    expect(metodoInicial([null, NUM, undefined, FACIAL])).toBe('external_device')
  })
})

describe('qué método depende de un aparato', () => {
  it('huella y facial sí; teclear no', () => {
    expect(requiereAparato('biometric')).toBe(true)
    expect(requiereAparato('external_device')).toBe(true)
    expect(requiereAparato('employee_number')).toBe(false)
  })

  /* ⚠️ Un método NUEVO no se vuelve "con aparato" por sí solo: hay que
     agregarlo a la lista. Se prefiere que amanezca en el respaldo a que un
     método sin dispositivo se robe la pestaña inicial. */
  it('un método desconocido no cuenta como aparato', () => {
    expect(requiereAparato('lo_que_sea')).toBe(false)
    expect(metodoInicial([NUM, { key: 'lo_que_sea' }])).toBe('employee_number')
  })
})

/* ── GUARDIA: que el Scanner de verdad USE la regla ───────────────────────
   Las pruebas de arriba fijan qué hace `metodoInicial`, pero nada impedía que
   alguien volviera a escribir `setActive(lista[0].key)` en el Scanner y la
   dejara huérfana. Eso **no truena en build ni en pruebas**: la regla seguiría
   verde y el kiosco amanecería en la pestaña equivocada otra vez.

   Es el patrón de `keepAlive.test.js` y `sombreado.test.js`: leer el código
   como texto, porque `vitest` corre en `node` sin DOM y el Scanner no se puede
   montar.                                                                   */
describe('la regla está cableada en el Scanner', () => {
  const scanner = readFileSync(
    fileURLToPath(new URL('../pages/Scanner.jsx', import.meta.url)), 'utf8')

  it('el Scanner importa y llama a metodoInicial', () => {
    expect(scanner).toMatch(/import\s*\{[^}]*metodoInicial[^}]*\}\s*from\s*'\.\.\/utils\/metodosCobro'/)
    expect(scanner).toMatch(/setActive\(\s*metodoInicial\(/)
  })

  /* 🚨 El patrón viejo, explícitamente prohibido. Si vuelve, es porque alguien
     deshizo la regla sin darse cuenta de que existía. */
  it('NO vuelve a elegir la pestaña por el orden de la lista', () => {
    expect(scanner).not.toMatch(/setActive\(\s*lista\[0\]/)
    expect(scanner).not.toMatch(/lista\.length\s*\?\s*lista\[0\]\.key/)
  })

  it('el Scanner usa el respaldo automático', () => {
    expect(scanner).toMatch(/metodoConRespaldo/)
  })

  /* 🚨 La guardia que de verdad importa de esta pareja. `metodoConRespaldo`
     recibe si el aparato está listo, y el hook arranca en `null` = todavía no
     se sabe. Pasarle `puente.listo` a secas haría que el respaldo disparara en
     el PRIMER render —antes de preguntarle a nadie— y la pestaña de la terminal
     externa sería inseleccionable: se saldría sola cada vez que alguien la
     eligiera. Verde en pruebas, verde en build, y el método inusable.
     Es la regla de "un default no es un valor conocido" de CLAUDE.md. */
  it('🚨 no decide el respaldo antes de saber si el aparato responde', () => {
    expect(scanner).toMatch(/!puente\.sabido\s*\|\|\s*puente\.listo/)
  })
})

/* ── RESPALDO AUTOMÁTICO cuando el aparato no responde ────────────────────
   El complemento de la regla de arriba. Aquella evita que el kiosco amanezca
   en la pestaña equivocada; esta evita que se quede en una pestaña MUERTA —
   que es peor, porque el aparato sigue poniendo su luz verde y nadie mira el
   kiosco para notarlo.                                                      */
describe('respaldo cuando el aparato no está disponible', () => {
  const NUM = { key: 'employee_number' }
  const TERM = { key: 'external_device' }
  const HUELLA = { key: 'biometric' }

  it('con el aparato listo no cambia nada', () => {
    expect(metodoConRespaldo([NUM, TERM], { metodo: 'external_device', aparatoListo: true }))
      .toEqual({ metodo: 'external_device', degradado: false, sinRespaldo: false })
  })

  /* El caso de Demo Company D: facial como principal, número tecleado como respaldo.
     Si el puente no arrancó tras un reinicio de Windows, la terminal sigue
     cobrando en vez de pasar el servicio entero sin registrar nada. */
  it('sin aparato cae al número tecleado', () => {
    expect(metodoConRespaldo([NUM, TERM], { metodo: 'external_device', aparatoListo: false }))
      .toEqual({ metodo: 'employee_number', degradado: true, sinRespaldo: false })
  })

  /* 🚨 `degradado` tiene que salir en true para que la pantalla lo DIGA. Un
     respaldo silencioso se lee como que el facial funciona, y entonces nadie
     repone el aparato: la unidad opera semanas tecleando números creyendo que
     es lo normal. */
  it('avisa que es un modo degradado, no lo hace en silencio', () => {
    const r = metodoConRespaldo([NUM, TERM], { metodo: 'external_device', aparatoListo: false })
    expect(r.degradado).toBe(true)
  })

  /* 🚨 Sin respaldo habilitado no hay a dónde caer: se CONSERVA el método del
     aparato para que la pantalla siga mostrando su fallo —que es lo
     accionable— y se marca `sinRespaldo` para poder decir que además falta
     habilitar el número en Configuración. */
  it('sin ningún método sin aparato, lo dice en vez de dejar la pantalla en blanco', () => {
    expect(metodoConRespaldo([TERM], { metodo: 'external_device', aparatoListo: false }))
      .toEqual({ metodo: 'external_device', degradado: true, sinRespaldo: true })
  })

  /* La huella también es un aparato, pero tiene su propio diagnóstico y lo
     resuelve `useLectorHuella`. Esta regla mira el método ACTIVO: si estás en
     huella, que el lector facial esté caído no te mueve de pestaña. */
  it('no arrastra a un método que no es el que está fallando', () => {
    expect(metodoConRespaldo([NUM, HUELLA], { metodo: 'employee_number', aparatoListo: false }))
      .toEqual({ metodo: 'employee_number', degradado: false, sinRespaldo: false })
  })

  it('sin método activo no inventa uno', () => {
    expect(metodoConRespaldo([NUM], { metodo: null, aparatoListo: false }).metodo).toBe(null)
  })

  it('tolera lista vacía o nula', () => {
    expect(metodoConRespaldo(null, { metodo: 'external_device', aparatoListo: false }))
      .toEqual({ metodo: 'external_device', degradado: true, sinRespaldo: true })
  })
})

/* Con terminal externa el respaldo tecleado vive DENTRO de su panel: la pestana
   "Numero de empleado" aparte no se dibuja (pedido de Demo Company D, oct-2026). El
   metodo sigue habilitado: el servidor lo exige para aceptar el cobro del campo. */
describe('qué pestañas se dibujan', () => {
  const claves = (lista) => pestanasVisibles(lista).map(m => m.key)

  it('con terminal y número habilitados, solo se dibuja la terminal', () => {
    expect(claves([NUM, FACIAL])).toEqual(['external_device'])
  })

  it('sin terminal no se toca nada: número y huella se dibujan como siempre', () => {
    expect(claves([NUM, HUELLA])).toEqual(['employee_number', 'biometric'])
    expect(claves([NUM])).toEqual(['employee_number'])
  })

  it('con terminal y sin número, queda solo la terminal', () => {
    expect(claves([FACIAL])).toEqual(['external_device'])
  })

  /* El respaldo de la huella SÍ salta a la pestaña del número: tiene que existir. */
  it('con huella y terminal juntas se dibuja todo', () => {
    expect(claves([NUM, HUELLA, FACIAL])).toEqual(['employee_number', 'biometric', 'external_device'])
  })

  it('tolera lista vacía o nula', () => {
    expect(pestanasVisibles(null)).toEqual([])
    expect(pestanasVisibles([])).toEqual([])
  })

  it('no quita el método de la lista de la unidad, solo de la barra', () => {
    const lista = [NUM, FACIAL]
    pestanasVisibles(lista)
    expect(lista).toEqual([NUM, FACIAL])
  })

  it('el Scanner dibuja la barra con pestanasVisibles', () => {
    const scanner = readFileSync(
      fileURLToPath(new URL('../pages/Scanner.jsx', import.meta.url)), 'utf8')
    expect(scanner).toMatch(/pestanasVisibles\(methods\)\.map/)
  })
})

/* Configuración → Cobro ya no ofrece el lector de huella USB (la huella se hace con la terminal),
   pero una unidad que YA lo tiene encendido debe poder apagarlo. */
describe('metodosOfrecidos (Configuración → Cobro)', () => {
  const lista = (bio) => [
    { key: 'employee_number', enabled: 1 },
    { key: 'biometric', enabled: bio },
    { key: 'external_device', enabled: 0 },
  ]

  it('con la huella USB apagada, su tarjeta no se ofrece', () => {
    expect(metodosOfrecidos(lista(0)).map(m => m.key)).toEqual(['employee_number', 'external_device'])
  })

  it('con la huella USB ENCENDIDA se sigue mostrando: si no, nadie podría apagarla', () => {
    expect(metodosOfrecidos(lista(1)).map(m => m.key)).toEqual(['employee_number', 'biometric', 'external_device'])
  })

  it('no toca los demás métodos ni su orden', () => {
    expect(metodosOfrecidos([{ key: 'external_device', enabled: 1 }, { key: 'employee_number', enabled: 0 }]).map(m => m.key))
      .toEqual(['external_device', 'employee_number'])
  })

  it('tolera una lista vacía o ausente', () => {
    expect(metodosOfrecidos()).toEqual([])
    expect(metodosOfrecidos(null)).toEqual([])
  })
})
