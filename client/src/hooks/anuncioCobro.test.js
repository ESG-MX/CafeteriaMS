import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
// fileURLToPath y no .pathname: la ruta del proyecto tiene espacios.
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   QUÉ SE ANUNCIA EN EL SCANNER CON LA TERMINAL EXTERNA.

   Dos garantías que NO truenan en build, NO rompen ninguna otra prueba y NO se
   ven en pantalla hasta que hay alguien enfrente. Por eso van barridas, igual
   que `context/keepAlive.test.js` y `server/routes/sombreado.test.js`.

   El origen (21-sep-2026, medido con un DS-K1T342MFWX-E1 real):
   - El aparato dispara ~1 evento cada 3 s con una cara enfrente, así que el
     evento siguiente al cobro tapaba el comprobante VERDE con un rechazo rojo
     de enfriamiento. La persona se iba creyendo que no había cobrado.
   - El cursor vivía en memoria (`useRef(1)`; desde el 25-sep sobrevive al F5,
     ver cursorLector.js), así que recargar la pestaña relee
     los últimos 2 minutos y volvía a anunciar —y en una unidad con
     `print_ticket = 1` a REIMPRIMIR— un cobro sin nadie enfrente.

   Ver CLAUDE.md → Terminal externa / reconocimiento facial
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

const SCANNER = leer('../pages/Scanner.jsx')
const PUENTE = leer('./usePuenteLector.js')
/* El hook SIN el bloque que reconstruye la espera al arrancar: esas asignaciones
   vienen de lo guardado (ya aprobado), no de un cobro de este ciclo, y tienen
   sus propias garantías en `cicloDeCobro.test.js` (sembrarEnfriamiento). */
const inicioSemilla = PUENTE.indexOf('const sembrado')
const PUENTE_CICLO = inicioSemilla < 0 ? PUENTE
  : PUENTE.slice(0, inicioSemilla) + PUENTE.slice(PUENTE.indexOf('})()', inicioSemilla) + 4)
/* Lo mismo para la HUELLA desde el 29-sep-2026: su semilla (sembrarEsperaHuella)
   viene de cobros ya aprobados y tiene sus garantías en cicloDeCobro.test.js. */
const HUELLA_SRC = leer('./useLectorHuella.js')
const inicioSemillaH = HUELLA_SRC.indexOf('const sembrado')
const HUELLA_CICLO = inicioSemillaH < 0 ? HUELLA_SRC
  : HUELLA_SRC.slice(0, inicioSemillaH) + HUELLA_SRC.slice(HUELLA_SRC.indexOf('})()', inicioSemillaH) + 4)

describe('el replay del aparato no se anuncia', () => {
  /* 🚨 La bandera es UNA PALABRA en un objeto. Extenderla al número tecleado o
     a la huella deja al cajero sin ver "ya estaba registrado" tras un reintento
     por red — y entonces teclea de nuevo creyendo que no cobró. Ahí `duplicada`
     es información legítima: `claveDeIntento` reusa la clave a propósito. */
  it('silenciarReplay se usa UNA sola vez en Scanner.jsx', () => {
    const usos = [...SCANNER.matchAll(/silenciarReplay:\s*true/g)]
    expect(usos, 'silenciarReplay se derramó a otro método de cobro').toHaveLength(1)
  })

  it('y va en el cableado de la terminal externa, no en otro', () => {
    /* El bloque de usePuenteLector, desde su apertura hasta el cierre del
       objeto de opciones. */
    const bloque = SCANNER.match(/usePuenteLector\(\{[\s\S]*?\n\s*\}\)/)
    expect(bloque, 'Scanner.jsx dejó de cablear usePuenteLector').toBeTruthy()
    expect(bloque[0]).toMatch(/silenciarReplay:\s*true/)
    expect(bloque[0]).toMatch(/external_device/)
  })

  it('hacerCobro condiciona setResult, no setRedCaida', () => {
    /* 🚨 `setRedCaida` FUERA del condicional: el estado del enlace es real
       venga de donde venga el resultado, y meterlo dentro dejaría encendido el
       aviso de "sin conexión" con la red de vuelta. */
    expect(SCANNER).toMatch(/if\s*\(!silenciarReplay\s*\|\|\s*anunciaResultado\([^)]*\)\)\s*setResult/)
    expect(SCANNER).toMatch(/^\s*setRedCaida\(!r\.alcanzoCentral\)/m)
  })

  /* `cobrarCon` tiene que reenviar el objeto COMPLETO. Si vuelve a
     desestructurar campo por campo, la bandera se pierde por el camino y el
     silencio deja de aplicarse — sin que nada falle. */
  it('cobrarCon reenvía los argumentos sin desestructurar', () => {
    const cobrarCon = SCANNER.match(/const cobrarCon = useCallback\(async \(([^)]*)\)/)
    expect(cobrarCon, 'Scanner.jsx dejó de definir cobrarCon').toBeTruthy()
    expect(cobrarCon[1].trim(), 'cobrarCon volvió a desestructurar: perdería silenciarReplay')
      .not.toMatch(/\{/)
  })
})

describe('el enfriamiento del aparato se calla los primeros segundos', () => {
  /* 🚨 Sin la condición, el aviso vuelve a salir a los ~3 s encima del
     comprobante de quien acaba de cobrar. Es el defecto que originó el cambio y
     revertirlo es borrar una línea. */
  it('usePuenteLector solo anuncia el enfriamiento si NO es reciente', () => {
    expect(PUENTE).toMatch(/avisoEnfriamiento/)
    expect(PUENTE, 'el aviso de enfriamiento perdió su gracia de silencio')
      .toMatch(/if\s*\(\s*frio\.anuncio\s*&&\s*!frio\.anuncio\.reciente\s*\)[\s\S]{0,160}avisoEnfriamiento\(frio\.anuncio\)/)
  })

  /* 🚨 Solo un cobro APROBADO enfría (23-sep-2026). El facial enfriaba cualquier
     resultado: a quien ya había usado su comida, el evento siguiente le decía
     "Compra ya registrada" encima de "Límite diario alcanzado". Volver al
     defecto es borrar una condición, y el hook no se puede montar en `node`. */
  it('los dos hooks enfrían SOLO tras un cobro aprobado', () => {
    const huella = leer('./useLectorHuella.js')
    for (const [nombre, src] of [['usePuenteLector', PUENTE_CICLO], ['useLectorHuella', HUELLA_CICLO]]) {
      const asignaciones = src.match(/vistos\.current\[[^\]]+\]\s*=/g) || []
      expect(asignaciones.length, `${nombre} dejó de enfriar`).toBeGreaterThan(0)
      const condicionadas = src.match(/if\s*\(\s*enfriaTrasCobro\([^)]*\)\s*\)\s*vistos\.current\[[^\]]+\]\s*=/g) || []
      expect(condicionadas.length, `${nombre} enfría sin pasar por enfriaTrasCobro`)
        .toBe(asignaciones.length)
    }
  })

  /* ⛔ La HUELLA es lo contrario y conviene fijarlo: el dedo se pone queriendo,
     así que un segundo intento SÍ merece respuesta. La diferencia es la
     intención, no el método. */
  it('la huella NO hereda la gracia', () => {
    const huella = leer('./useLectorHuella.js')
    expect(huella).toMatch(/avisoEnfriamiento/)
    expect(huella, 'la huella se quedó sin anunciar su enfriamiento')
      .not.toMatch(/frio\.reciente/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LA ESPERA TRAS UN F5, Y EL AVISO QUE SE QUEDABA CONGELADO (24-sep-2026).

   Prueba 2, cobro 319: tras recargar sin red, el lector relee el cobro y el
   enfriamiento arrancaba en el F5, no en el cobro — los primeros intentos de
   quien seguía enfrente caían en la gracia de 5 s y no se anunciaban. Y el
   aviso "espera 54 s" seguía en pantalla cinco minutos después.
   Las dos correcciones son una palabra cada una: revertirlas no truena nada.
───────────────────────────────────────────────────────────────────────── */
describe('el enfriamiento cuenta desde el cobro, y su aviso vence', () => {
  it('los dos hooks enfrían con inicioEnfriamiento, no con Date.now()', () => {
    const huella = leer('./useLectorHuella.js')
    for (const [nombre, src] of [['usePuenteLector', PUENTE_CICLO], ['useLectorHuella', HUELLA_CICLO]]) {
      const asignaciones = src.match(/vistos\.current\[[^\]]+\]\s*=\s*[^\n]+/g) || []
      expect(asignaciones.length, `${nombre} dejó de enfriar`).toBeGreaterThan(0)
      for (const a of asignaciones)
        expect(a, `${nombre} volvió a contar la espera desde ahora`).toMatch(/inicioEnfriamiento\(/)
    }
  })

  it('los dos hooks anuncian la espera con avisoEnfriamiento (lleva su vencimiento)', () => {
    const huella = leer('./useLectorHuella.js')
    for (const src of [PUENTE, huella])
      expect(src).not.toMatch(/reason:\s*motivoEnfriamiento/)
  })

  it('el Scanner quita el aviso cuando vence, sin pisar un resultado nuevo', () => {
    expect(SCANNER, 'el Scanner dejó de limpiar el aviso vencido').toMatch(/msParaLimpiar\(result\)/)
    expect(SCANNER, 'la limpieza debe comparar contra el mismo resultado')
      .toMatch(/setResult\(\s*r\s*=>\s*\(?\s*r\s*===\s*result/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL F5 NO CONVIERTE EN COBRO UN EVENTO QUE LA ESPERA FRENÓ (24-sep-2026).

   Las reglas viven en cicloDeCobro.js (enfriamientoFacial, sembrarEnfriamiento)
   con sus pruebas; aquí se fija el CABLEADO, que el hook no deja probar.
   Revertir cualquiera de estas líneas no truena en build.
───────────────────────────────────────────────────────────────────────── */
describe('el aparato decide la espera con dos relojes', () => {
  it('decide con enfriamientoFacial y la hora del evento, no con la actual', () => {
    expect(PUENTE).toMatch(/const hora = horaDelEvento\(ev\)/)
    expect(PUENTE).toMatch(/enfriamientoFacial\(vistos\.current\[[^\]]+\],\s*hora\)/)
    expect(PUENTE, 'volvió la espera de un solo reloj').not.toMatch(/[^a-zA-Z]enfriamiento\(vistos\.current/)
  })

  it('guarda los dos relojes al cobrar', () => {
    expect(PUENTE).toMatch(/vistos\.current\[[^\]]+\]\s*=\s*\{\s*evento:\s*hora,\s*proceso:\s*inicioEnfriamiento\(/)
  })

  it('la espera reconstruida se espera ANTES de procesar el primer evento', () => {
    const espera = PUENTE.search(/\n\s*if \(cobrables\.length\) await sembrado\r?\n/)
    const ciclo = PUENTE.indexOf('for (const ev of cobrables)')
    expect(espera, 'nadie espera la reconstrucción (o la condición cambió)').toBeGreaterThan(-1)
    expect(espera, 'se procesan eventos antes de reconstruir la espera').toBeLessThan(ciclo)
  })

  it('la hora del evento viaja al cobro', () => {
    expect(PUENTE).toMatch(/cobrarRef\.current\(\{[\s\S]{0,120}ocurridoEn:/)
    const bloque = SCANNER.match(/usePuenteLector\(\{[\s\S]*?\n\s*\}\)/)[0]
    expect(bloque).toMatch(/cobrar:\s*\(\{\s*id,\s*clave,\s*ocurridoEn\s*\}\)/)
    expect(bloque).toMatch(/semilla:\s*sinRed\.semillaEnfriamiento/)
  })

  it('la huella NO cambia: sigue con su regla de un reloj', () => {
    const huella = leer('./useLectorHuella.js')
    expect(huella).toMatch(/enfriamiento\(vistos\.current/)
    // La huella reconstruye su espera con SU función (sembrarEsperaHuella), nunca con la del aparato
    expect(huella).not.toMatch(/enfriamientoFacial|sembrarEnfriamiento|semillaEnfriamiento/)
  })

  /* 🚨 El cursor guardado (25-sep-2026). Dos líneas cuyo orden ES la garantía:
     verificar ANTES de juzgar la tanda (o un lector reiniciado deja de cobrar),
     y guardar DESPUÉS de procesarla (o un F5 a media tanda pierde un cobro). */
  it('el cursor guardado se verifica antes de la tanda y se guarda después', () => {
    const verifica = PUENTE.indexOf('verificarCursor(eventos, restaurado)')
    const juzga = PUENTE.indexOf('cobrablesDe(lote')
    const ciclo = PUENTE.indexOf('for (const ev of cobrables)')
    const guarda = PUENTE.indexOf('guardarCursor(')
    expect(verifica, 'el cursor restaurado ya no se verifica').toBeGreaterThan(-1)
    expect(verifica).toBeLessThan(juzga)
    expect(guarda, 'el cursor se guarda antes de procesar la tanda').toBeGreaterThan(ciclo)
    expect(PUENTE.match(/guardarCursor\(/g), 'se guarda en más de un lugar').toHaveLength(1)
    expect(PUENTE, 'un cursor que no verifica debe arrancar en frío')
      .toMatch(/if \(!v\.valido\) \{[\s\S]{0,300}borrarCursor\(\)[\s\S]{0,40}cursor\.current = 1/)
  })

  /* 🚨 Lo que el cursor abrió (revisión del 25-sep-2026): un cobro que terminó
     en error se perdía al F5. Borrar lo guardado y pausar el guardado es lo que
     lo deja reintentable; quitar cualquiera de las dos no truena nada. */
  it('un cobro en error borra lo guardado y pausa el guardado', () => {
    expect(PUENTE, 'un error ya no deja el evento reintentable')
      .toMatch(/if \(reintentable\(r\?\.resultado\)\) \{\s*sinGuardarHasta\.current = Date\.now\(\) \+ PAUSA_TRAS_ERROR_MS\s*borrarCursor\(\)/)
    expect(PUENTE, 'el guardado ya no respeta la pausa tras un error')
      .toMatch(/if \(Date\.now\(\) >= sinGuardarHasta\.current\)\s*guardarCursor\(/)
  })

  /* 🚨 Lo registrado con CafeteriaMS OCULTO no se cobra (decisión de negocio,
     25-sep-2026). Cuatro líneas sostienen la regla y ninguna truena si se
     borra: juzgar la tanda ANTES de cobrar, vaciarla si se omite, marcar al
     ocultarse y revisar al instante al volver. Ver utils/bloqueo.js. */
  it('lo registrado con CafeteriaMS oculto no llega al ciclo de cobro', () => {
    const foto = PUENTE.indexOf('const foto = fotoAlPedir(vis.current, document.hidden)')
    const pide = PUENTE.indexOf('await pedirAlPuente(rutaEventos(')
    const juzga = PUENTE.indexOf('juzgarTanda(vis.current, foto')
    const ciclo = PUENTE.indexOf('for (const ev of cobrables)')
    expect(foto, 'la foto se toma al PEDIR, no al recibir').toBeGreaterThan(-1)
    expect(foto).toBeLessThan(pide)
    expect(juzga, 'la tanda ya no se juzga antes de cobrar').toBeGreaterThan(pide)
    expect(juzga).toBeLessThan(ciclo)
    expect(PUENTE, 'una tanda omitida debe quedar vacía')
      .toMatch(/const cobrables = juicio\.omitir \? \[\] : todos/)
  })

  it('al ocultarse marca el corte, y al volver a verse revisa al instante', () => {
    expect(PUENTE).toMatch(/if \(document\.hidden\) \{ vis\.current = alOcultar\(vis\.current\); marcarCorte\(\); return \}\s*clearTimeout\(rearme\)\s*ciclo\(\)/)
    expect(PUENTE).toMatch(/addEventListener\('visibilitychange', alCambiarVisibilidad\)/)
    expect(PUENTE).toMatch(/removeEventListener\('visibilitychange', alCambiarVisibilidad\)/)
  })

  it('la marca del corte se quita DESPUÉS de guardar el cursor', () => {
    const guarda = PUENTE.indexOf('guardarCursor(')
    const quita = PUENTE.indexOf('quitarCorte()')
    expect(quita, 'la marca del corte ya no se quita').toBeGreaterThan(-1)
    expect(quita, 'un F5 entre las dos cobraría lo del bloqueo').toBeGreaterThan(guarda)
  })

  /* 🚨 Lo que se SUBE a la central no cambia: la hora del lector va en la parte
     local del renglón, nunca en `cobro`. Si llegara a `cobro`, se mandaría a
     /cobro/sync. */
  it('en la cola, la hora del lector va en `local`, no en `cobro`', () => {
    const local = leer('./useCobroLocal.js')
    const cobro = local.match(/cobro:\s*\{[\s\S]*?\n\s*\},/)
    expect(cobro, 'useCobroLocal dejó de armar el cobro').toBeTruthy()
    expect(cobro[0]).not.toMatch(/ocurrido/)
    expect(local).toMatch(/local:\s*\{[\s\S]*?ocurrido_en:\s*ocurridoEn[\s\S]*?\n\s*\},/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LA TARJETA ROJA QUE SE QUEDABA CON EL LECTOR YA SANO (27-sep-2026).

   Tras suspender el equipo, el lector de huella se recupera solo (B11), pero
   la captura que cortó la falla se pintaba como rechazo: "Servicio biométrico
   no disponible" seguía en rojo con el panel diciendo "Coloca el dedo". Se
   calla por la MARCA del error, no por su texto: por texto, "no disponible"
   también atraparía "Lector no disponible" y callaría una terminal muerta.
───────────────────────────────────────────────────────────────────────── */
describe('la huella calla la falla del servicio: la dice el panel del lector', () => {
  const huella = leer('./useLectorHuella.js')
  const silencio = huella.match(/if \(esDelLector && \(([^\n]*)\)\) \{/)

  it('la rama silenciosa reconoce servicioCaido', () => {
    expect(silencio, 'cambió la rama silenciosa del ciclo de huella').toBeTruthy()
    expect(silencio[1]).toMatch(/e\?\.servicioCaido/)
  })

  it('y no calla por el texto "no disponible"', () => {
    expect(silencio[1]).not.toMatch(/disponible/i)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   SIN RED, LA HUELLA NO ESPERA A LA RED (B6b-1, 27-sep-2026).

   El ciclo se arma UNA vez: si leyera `hayEnlace` directo se quedaría con el
   valor de cuando se armó y el arreglo no haría nada, sin tronar en build ni
   en ninguna otra prueba.
───────────────────────────────────────────────────────────────────────── */
describe('la huella decide de dónde salen las plantillas con el enlace ACTUAL', () => {
  const huella = leer('./useLectorHuella.js')
  // \r?\n: el repo convive con finales de línea de Windows
  const obtener = huella.match(/const obtenerPlantillas = async[\s\S]*?\r?\n  \}\r?\n/)

  it('obtenerPlantillas consulta la regla con hayEnlaceRef.current', () => {
    expect(obtener, 'cambió obtenerPlantillas').toBeTruthy()
    expect(obtener[0]).toMatch(/fuenteDePlantillas\(/)
    expect(obtener[0]).toMatch(/hayEnlaceRef\.current/)
    expect(obtener[0], 'lee el hayEnlace congelado del render en que se armó el ciclo')
      .not.toMatch(/[^.\w]hayEnlace(?![\w:])/)   // `hayEnlace:` como llave sí se vale
  })

  it('el ref se actualiza en cada render, junto a cobrar y mostrar', () => {
    expect(huella).toMatch(/hayEnlaceRef\.current = hayEnlace/)
  })

  it('el ciclo anuncia "sin plantillas y sin red" como error, no como rechazo', () => {
    expect(huella).toMatch(/else if \(e\?\.sinPlantillasSinRed\) \{\s*(\/\*[\s\S]*?\*\/\s*)?mostrarRef\.current\(\{ status: 'error'/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   EL AVISO "SIN CONEXIÓN" DE LA HUELLA SE VA AL VOLVER LA RED (28-sep-2026).

   Se quedaba en pantalla con la red de vuelta, hasta el siguiente dedo o un
   F5. La regla vive en cicloDeCobro.js (quitarAlVolverRed); aquí se fija el
   cableado, que es lo que se pierde en silencio: una rama sin la marca deja
   su aviso pegado, y un efecto que borre sin la regla quitaría cobros.
───────────────────────────────────────────────────────────────────────── */
describe('el aviso sin red de la huella se quita al volver el enlace', () => {
  const huella = leer('./useLectorHuella.js')

  it('las dos ramas de "sin conexión" marcan el aviso sinRed', () => {
    expect(huella).toMatch(/centralNoRespondio\(e\)\) \{[\s\S]*?mostrarRef\.current\(\{ status: 'error', sinRed: true, reason: mensajeDeFallo\(e\) \}\)/)
    expect(huella).toMatch(/else if \(e\?\.sinPlantillasSinRed\) \{[\s\S]*?mostrarRef\.current\(\{ status: 'error', sinRed: true, reason: e\.message \}\)/)
  })

  it('solo esas dos: ningún otro aviso de la huella lleva la marca', () => {
    expect(huella.match(/sinRed: true/g)).toHaveLength(2)
  })

  it('el Scanner borra con la regla, al cambiar el enlace', () => {
    const efecto = SCANNER.match(/const habiaEnlaceRef = useRef\(hayEnlace\)[\s\S]*?\}, \[hayEnlace\]\)/)
    expect(efecto, 'cambió el efecto que quita el aviso sin red').toBeTruthy()
    expect(efecto[0]).toMatch(/setResult\(r => \(quitarAlVolverRed\(habia, hayEnlace, r\) \? null : r\)\)/)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   LA ESPERA DE LA HUELLA SE RECONSTRUYE ANTES DEL PRIMER DEDO (29-sep-2026).

   Sin el `await sembrado`, el primer dedo tras un F5 se revisaba con la espera
   vacía y pasaba: justo el caso que el cambio existe para cerrar. Y el cableado
   del aparato NO se tocó: sigue con su propia semilla.
───────────────────────────────────────────────────────────────────────── */
describe('la huella reconstruye su espera tras un F5, sin tocar la del aparato', () => {
  const huella = leer('./useLectorHuella.js')

  it('el ciclo ESPERA la semilla antes de revisar la espera del primer dedo', () => {
    const i = huella.indexOf('await sembrado')
    const j = huella.indexOf('enfriamiento(vistos.current, empleadoId)')
    expect(i, 'el ciclo ya no espera la semilla').toBeGreaterThan(-1)
    expect(j).toBeGreaterThan(-1)
    expect(i, 'la semilla se espera DESPUÉS de revisar la espera').toBeLessThan(j)
  })

  it('la semilla se pide desde la ref, para no quedarse con la de otro render', () => {
    expect(huella).toMatch(/await semillaRef\.current\?\.\(\)/)
    expect(huella).toMatch(/semillaRef\.current = semilla/)
  })

  it('el Scanner le da a la huella SU semilla y al aparato la suya', () => {
    const lector = SCANNER.match(/useLectorHuella\(\{[\s\S]*?\n  \}\)/)
    const puente = SCANNER.match(/usePuenteLector\(\{[\s\S]*?\n  \}\)/)
    expect(lector, 'cambió el cableado de la huella').toBeTruthy()
    expect(puente, 'cambió el cableado del aparato').toBeTruthy()
    expect(lector[0]).toMatch(/semilla: sinRed\.semillaHuella/)
    expect(puente[0]).toMatch(/semilla: sinRed\.semillaEnfriamiento/)
    expect(puente[0]).not.toMatch(/semillaHuella/)
  })

  /* 🚨 La compensación del reloj del lector (eventosLector.js → esRancio) tiene
     UN solo punto de entrada: el hook lee `lector` de la respuesta de /eventos y
     se lo pasa a `cobrablesDe`. Si alguna de las dos líneas se pierde no truena
     nada —`desfaseMs` vale 0 por omisión— y el lector atrasado vuelve a dejar a
     todo el mundo sin cobrar en silencio. */
  it('el desfase del lector llega de /eventos a cobrablesDe', () => {
    expect(PUENTE, 'el hook dejó de leer `lector` de /eventos')
      .toMatch(/const \{ eventos, lector \} = await pedirAlPuente\(rutaEventos\(/)
    expect(PUENTE, 'cobrablesDe ya no recibe el desfase')
      .toMatch(/cobrablesDe\(lote, \{[^}]*desfaseMs: lector\?\.desfase_ms[^}]*\}\)/)
  })

  /* La hora que se DEVUELVE sigue siendo la del lector: la espera por persona la
     compara contra horas del lector guardadas. El hook no debe corregirla. */
  it('el hook no corrige la hora del evento por su cuenta', () => {
    expect(PUENTE).toMatch(/const hora = horaDelEvento\(ev\)/)
    // El desfase se USA en un solo sitio del hook: entregárselo a cobrablesDe.
    // Cualquier otro uso es aritmética de relojes fuera de eventosLector.js.
    // Se cuenta sobre el CÓDIGO: los comentarios pueden nombrarlo.
    const CODIGO = PUENTE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(CODIGO.match(/lector\?\.desfase_ms/g), 'el desfase se usa fuera de cobrablesDe')
      .toHaveLength(1)
    expect(CODIGO.match(/\bdesfase_ms\b/g)?.length ?? 0, 'el hook toca desfase_ms por otro camino')
      .toBe(1)
  })
})
