/* Las reglas puras de los eventos de una TERMINAL EXTERNA (hoy el Hikvision
   por ISAPI). Viven aquí y no en el puente ni en el Scanner porque el puente
   debe ser el eslabón más tonto posible —sin estado, sin decisiones— y porque
   `vitest` corre en `node`: dentro de un .jsx esto no se podría probar.

   El contrato está MEDIDO contra el aparato (19-sep-2026) y documentado en
   COBRO-FACIAL.md → Contrato ISAPI verificado. Lo que llega es una AFIRMACIÓN
   ya emitida, no algo que CafeteriaMS pueda comprobar; de todo el evento solo se usan
   tres campos. */

/* Cuánto puede tener un evento y seguir siendo cobrable.
   🚨 NO es lo mismo que la cola sin conexión, y se resuelven AL REVÉS: ahí la
   comida se sirvió y el cobro se decidió con alguien enfrente, así que se
   CONSERVA a toda costa. Aquí no pasó ninguna de las dos cosas — si el puente o
   la pestaña estuvieron caídos durante el servicio, al volver no se le debe
   cobrar a gente que ya se fue. Esto DESCARTA. */
export const MAX_ANTIGUEDAD_MS = 2 * 60 * 1000

/* `minor` es el discriminador de CÓMO se identificó la persona.
   ⛔ NO usar `currentVerifyMode`: es el modo configurado de la puerta y sale
   idéntico en todos los eventos, así que huella, tarjeta y contraseña cobrarían
   como si fueran cara. */
export const MINOR_ROSTRO = 75

/* 🚨 Y el `minor` SOLO no basta: en el log del aparato convive un
   `major 2 / minor 38` que no es una huella. Importa MÁS desde que `minors` es
   configurable: con '75,38' ese evento queda a un filtro de distancia, y la
   garantía vivía en el aparato —el puente pide 5— y no en CafeteriaMS. */
export const MAJOR_ACCESO = 5

/* Huella del mismo aparato: confirmada el 20-sep-2026 con un dedo enrolado
   (COBRO-FACIAL.md → Decisión 9). */
export const MINOR_HUELLA = 38

/* Traduce el evento del aparato al contrato acordado. Los nombres son los de la
   columna (`external_employee_id`) para no inventar un tercero por el camino.
   ⛔ `name` viene en el evento y NO se usa: es lo que alguien tecleó en
   iVMS-4200, mientras que el de CafeteriaMS es el de nómina. Si difieren, el ticket
   diría un nombre y el reporte otro. La identidad la resuelve CafeteriaMS desde su
   padrón — misma regla que ya rige en comandas. */
export const normalizar = (ev) => ({
  external_employee_id: String(ev?.employeeNoString ?? '').trim(),
  ocurrido_en: ev?.time ?? null,
  evento_id: ev?.serialNo ?? null,
})

/* Clave de idempotencia del cobro.
   🚨 El `serialNo` SOLO no sirve: es un contador local del aparato y vuelve a
   empezar en 1 si se limpia el log, se resetea de fábrica o se reemplaza el
   equipo por garantía. Como `UQ_purchases_request` es único por unidad PARA
   SIEMPRE, un serialNo reiniciado chocaría con un cobro viejo y la central
   devolvería aquel como `duplicada: true` — HTTP 200, se ve como éxito, y nadie
   cobró. Con la fecha dentro, un contador reiniciado no puede chocar con nada
   viejo, y dentro del mismo día el serialNo sí es único. */
export const claveDelEvento = (ev) =>
  `face:${ev?.serialNo}:${String(ev?.time ?? '').slice(0, 10)}`

/* ¿El evento es viejo? Compara la hora del APARATO contra la del kiosco.
   ⚠️ Son DOS RELOJES. Si el del lector se va, todo parece rancio (nadie cobra)
   o nada lo parece (se cobran eventos viejos). Un evento en el FUTURO se acepta
   —es desfase, no antigüedad—, que es el mismo criterio que el enfriamiento por
   persona. Si el desfase se vuelve un problema real, se mide contra el
   `serialNo` en vez del reloj. */
export function esRancio(ev, ahora = Date.now(), maxMs = MAX_ANTIGUEDAD_MS, desfaseMs = 0) {
  const t = Date.parse(ev?.time ?? '')
  if (Number.isNaN(t)) return true   // sin hora no se puede saber: no se cobra
  /* `desfaseMs` = hora del lector − hora del kiosco, medida por el puente.
     Restarlo pasa la hora del evento a la línea de tiempo del kiosco, que es
     contra la que se juzga. Con 0 (sin medición) es la comparación de siempre. */
  return ahora - (t - desfaseValido(desfaseMs)) > maxMs
}

/* Diferencia entre el reloj del lector y el del kiosco que se acepta compensar.
   🚨 Más allá de esto no es deriva sino otra cosa (zona horaria, formato, un
   lector sin poner en hora): compensarlo taparía el problema con un número
   inventado. Fuera de rango, ilegible o ausente vale 0 = comportamiento de
   antes de la compensación, que es el fallo conocido y visible. */
export const DESFASE_MAX_MS = 12 * 60 * 60 * 1000
export const desfaseValido = (v) =>
  (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= DESFASE_MAX_MS ? v : 0)

/* La hora del evento según el LECTOR, en ms.
   🔑 Existe para juzgar un evento RELEÍDO como se juzgó en su momento: tras un
   F5 el lector entrega sus últimos 2 min, y compararlos contra la hora actual
   dejaba pasar como cobro nuevo un evento que la espera de 60 s había frenado
   (24-sep-2026, prueba grande: 4.º "por enviar" que la central rechazó).
   ⛔ NO se guarda en la base: solo decide la espera en el kiosco. La hora del
   cobro (`captured_at`) sigue siendo la del kiosco al procesarlo.
   Si no es creíble —ilegible o más de 30 s en el futuro— se usa la actual. */
export const TOLERANCIA_FUTURO_MS = 30_000
export function horaDelEvento(ev, ahora = Date.now()) {
  const t = Date.parse(ev?.ocurrido_en ?? '')
  /* Solo la CREDIBILIDAD se juzga en hora del kiosco (quitando el desfase que
     `cobrablesDe` estampó en el evento). Lo que se DEVUELVE sigue siendo la
     hora del lector: la espera la compara contra otras horas del lector —las de
     los cobros anteriores, guardadas así— y mezclar líneas de tiempo movería
     esa espera por el desfase. */
  const enHoraDelKiosco = t - desfaseValido(ev?.desfase_ms)
  return Number.isFinite(t) && enHoraDelKiosco <= ahora + TOLERANCIA_FUTURO_MS ? t : ahora
}

/* Dónde seguir la próxima vuelta.
   🚨 `beginSerialNo` es INCLUSIVO, así que hay que pedir `último visto + 1` o
   se reprocesa un evento en cada vuelta.
   🚨 Y el `serialNo` NO sigue el orden del tiempo (se midió: el 73 es de las
   09:15 y el 74 de las 09:09), así que el cursor es el MÁXIMO de la tanda, no
   el del último elemento. Tomar `eventos.at(-1)` dejaría eventos sin procesar
   para siempre. */
export function siguienteCursor(eventos, cursorActual = 0) {
  const seriales = (eventos || [])
    .map(e => Number(e?.serialNo))
    .filter(n => Number.isFinite(n))
  return Math.max(cursorActual, ...seriales, 0) + (seriales.length ? 1 : 0)
}

/* Qué `minor` cuenta como cobro en ESTA unidad. Llega como dato desde
   `client_devices.minors` y puede ser más de uno: '75' rostro, '38' huella del
   mismo aparato (medido el 20-sep-2026), '75,38' los dos.
   🔑 Que sea dato y no código es lo que permite que una unidad cobre por huella
   con el mismo equipo sin desplegar nada — el caso de Demo Company B.
   ⚠️ Lo que no se pueda leer como número se descarta: un `minors` mal tecleado
   debe dejar a la unidad sin cobrar por aparato (y con el respaldo por número
   a un clic), no cobrar con un filtro que acepta cualquier cosa. */
export function minoresDe(valor) {
  if (valor === null || valor === undefined || valor === '') return [MINOR_ROSTRO]
  const lista = (Array.isArray(valor) ? valor : String(valor).split(','))
    .map(v => Number(String(v).trim()))
    .filter(n => Number.isInteger(n))
  return lista.length ? lista : []
}

/* Las modalidades que ofrece la pantalla de Configuración en vez de un número
   tecleado. Solo dicen QUÉ minors se guardan; `minoresDe` sigue siendo quien
   los interpreta, y el servidor quien rechaza lo que no sea número. */
export const MODALIDADES = Object.freeze([
  { valor: String(MINOR_ROSTRO),                    etiqueta: 'Rostro' },
  { valor: String(MINOR_HUELLA),                    etiqueta: 'Huella' },
  { valor: `${MINOR_ROSTRO},${MINOR_HUELLA}`,       etiqueta: 'Rostro y huella' },
])

/* Qué modalidad es un `minors` guardado, o null si es otra cosa (un valor
   tecleado a mano antes de que existiera el selector). Ignora orden y espacios:
   '38, 75' es lo mismo que '75,38'. */
const claveDeMinors = (valor) =>
  [...new Set(minoresDe(valor))].sort((a, b) => a - b).join(',')

export function modalidadDe(valor) {
  const clave = claveDeMinors(valor)
  return MODALIDADES.find(m => claveDeMinors(m.valor) === clave) || null
}

/* Qué se le pide hacer a quien está frente a la terminal, según lo que cobra.
   Lo que no se reconoce cae en el mensaje que cubre las dos: mejor genérico que
   pedir un rostro a quien cobra por huella. */
export function pedidoAlComensal(valor) {
  const m = modalidadDe(valor)
  if (m?.valor === String(MINOR_ROSTRO)) return 'Acerca tu rostro al lector'
  if (m?.valor === String(MINOR_HUELLA)) return 'Coloca tu dedo en el lector'
  return 'Acerca tu rostro o coloca tu dedo en el lector'
}

/* Qué hacer con una tanda de eventos: qué se cobra y dónde queda el cursor.
   El cursor avanza sobre TODOS los eventos vistos, incluidos los descartados —
   si no, un evento rancio se reprocesaría en cada vuelta para siempre. */
export function cobrablesDe(eventos,
  { ahora = Date.now(), minor = MINOR_ROSTRO, major = MAJOR_ACCESO, desfaseMs = 0 } = {}) {
  const tanda = (eventos || []).filter(Boolean)
  const aceptados = minoresDe(minor)
  /* El desfase (lector − kiosco) con que se JUZGÓ la tanda. Se estampa en cada
     cobrable para que `horaDelEvento(ev)` lo lea sin cambiar la llamada del
     hook. No viaja al cobro: `cobrar()` recibe campos nombrados. */
  const desfase = desfaseValido(desfaseMs)
  const cobrables = tanda
    .filter(e => e.major === major && aceptados.includes(e.minor))
    .filter(e => !esRancio(e, ahora, MAX_ANTIGUEDAD_MS, desfase))
    .filter(e => normalizar(e).external_employee_id !== '')
    .map(e => ({ ...normalizar(e), clave: claveDelEvento(e), desfase_ms: desfase }))
    /* 🚨 En orden de TIEMPO, no de serialNo (que no lo sigue, ver arriba): la
       espera por persona depende de procesar primero el cobro y después lo que
       vino detrás. `sort` es estable, así que empates conservan su orden. */
    .sort((a, b) => Date.parse(a.ocurrido_en) - Date.parse(b.ocurrido_en))
  return { cobrables, cursor: siguienteCursor(tanda) }
}
