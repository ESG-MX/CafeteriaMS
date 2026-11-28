import { nuevaClave, mensajeDeFallo, centralNoRespondio } from './conexion'

/* Las reglas que TODO cobro comparte, venga la identidad de un número
   tecleado, de una huella o de una terminal externa. Viven aquí y no en el
   Scanner porque las pruebas corren en `node` sin DOM.
   Ver COBRO-FACIAL.md → Prerrequisito: partir el Scanner. */

/* Cuánto espera una persona para poder volver a cobrar. El servidor también lo
   rechaza (anti-duplicado de 60 s), así que esto no es la garantía: es no
   gastar el viaje ni hacer esperar a quien está formado. */
export const ENFRIAMIENTO_MS = 60_000

/* Cuánto se calla el enfriamiento antes de anunciarlo.
   🚨 El aparato dispara por cara DETECTADA, no por intención de pagar: se midió
   ~1 evento cada 3 s con alguien parado enfrente (COBRO-FACIAL.md → hallazgo 1).
   Sin esta gracia, el evento siguiente al cobro tapaba el comprobante verde con
   un rechazo rojo a los 3 segundos y la persona se iba creyendo que no cobró
   —reproducido el 21-sep-2026—. Pasada la gracia SÍ se anuncia: quien sigue
   parado está esperando algo y merece saber que su cobro ya está hecho.
   ⚠️ Es una TOLERANCIA, no un reloj: la cadencia la pone el aparato, así que con
   ~3 s entre eventos el primero anunciado cae cerca de los 6 s, no de los 5. */
export const GRACIA_ANUNCIO_MS = 5_000

/* Cuánto sigue valiendo la clave de un cobro que falló por red. Holgado para
   cubrir el reintento del cajero, corto para no alcanzar la siguiente comida. */
export const VENTANA_REINTENTO = 120_000

/* ¿Esta persona ya cobró hace un momento?
   🚨 Un `visto` en el FUTURO deja pasar, no bloquea: un reloj movido hacia
   atrás daba "espera 3600 s" y dejaba sin comer. El anti-duplicado del
   servidor corre contra SU reloj y sí atraparía un doble. */
export function enfriamiento(vistos, id, ahora = Date.now()) {
  const visto = vistos?.[id] || 0
  const transcurrido = ahora - visto
  if (transcurrido < 0 || transcurrido >= ENFRIAMIENTO_MS) return { permitido: true }
  return {
    permitido: false,
    esperaSeg: Math.ceil((ENFRIAMIENTO_MS - transcurrido) / 1000),
    /* ⛔ Lo lee SOLO el camino del aparato. La HUELLA lo ignora a propósito: el
       dedo se pone queriendo, así que un segundo intento merece respuesta
       siempre. La diferencia es la INTENCIÓN, no el método. */
    reciente: transcurrido < GRACIA_ANUNCIO_MS,
  }
}

export const motivoEnfriamiento = (seg) =>
  `Compra ya registrada — espera ${seg} s para volver a cobrar`

/* Desde CUÁNDO cuenta el enfriamiento de un cobro que se acaba de resolver.
   🚨 Un cobro RELEÍDO (`duplicada`) cuenta desde su hora ORIGINAL, no desde
   ahora. Tras un F5 el lector relee sus últimos 2 min: con `Date.now()` la
   espera arrancaba en el F5, y los intentos de quien seguía enfrente caían en
   la gracia de 5 s y no se anunciaban — el lector decía "gracias" y la pantalla
   nada (prueba 2, 24-sep-2026, cobro 319).
   Una hora futura o ilegible cae en "ahora", el mismo criterio que
   `enfriamiento()`: un reloj desfasado no debe alargar la espera. */
export function inicioEnfriamiento(resultado, ahora = Date.now()) {
  const t = resultado?.duplicada ? Date.parse(resultado.timestamp) : NaN
  return Number.isFinite(t) && t <= ahora ? t : ahora
}

/* Espera del cobro por APARATO: DOS relojes, y frena si cualquiera frena.
   `visto` = { evento, proceso }:
   - `proceso`: cuándo se registró el cobro en este kiosco (o su hora original
     si fue releído). Es la regla de siempre, y la ÚNICA que se anuncia.
   - `evento`: la hora del lector del evento que cobró. Compara contra la hora
     del lector del evento nuevo — los dos del mismo reloj.
   🚨 La segunda existe por la prueba grande del 24-sep-2026: tras un F5 el
   lector relee sus últimos 2 min y un evento que la espera había frenado,
   juzgado contra la hora actual, pasaba como comida nueva. Juzgado contra su
   propia hora, sigue frenado — y en silencio, porque es viejo.
   ⚠️ Solo cambia el resultado de un evento procesado TARDE (releído o
   recuperado): en vivo las dos horas coinciden. Y solo frena lo que en su hora
   estuvo a menos de 60 s de un cobro de esa persona, que la central también
   rechazaría. */
export function enfriamientoFacial(visto, horaEvento, ahora = Date.now()) {
  if (!visto) return { permitido: true }
  const porProceso = enfriamiento({ x: visto.proceso }, 'x', ahora)
  const porEvento  = enfriamiento({ x: visto.evento }, 'x', horaEvento)
  if (porProceso.permitido && porEvento.permitido) return { permitido: true }
  /* Un evento ANTERIOR al que fijó la espera es viejo por definición —releído
     tras un F5 o llegado fuera de orden—: se frena en silencio. Sin esto, con la
     espera reconstruida, el cobro original releído anunciaba "espera N s" sin
     nadie enfrente. */
  const viejo = Number.isFinite(horaEvento) && horaEvento < visto.evento
  return { permitido: false, anuncio: porProceso.permitido || viejo ? null : porProceso }
}

/* Reconstruye la espera del cobro por APARATO al arrancar, con lo que el kiosco
   ya tiene guardado: pendientes de la cola y cobros que la central confirmó.
   🚨 Cubre lo que la relectura no alcanza: si el cobro original ya salió de los
   2 min que el lector entrega pero un evento frenado detrás de él no, ese
   evento llegaba con la espera vacía y se cobraba.
   Solo lo aprobado cuenta —los rechazados de la cola no se cobraron— y solo lo
   de esta unidad. Por persona se queda lo más reciente de cada reloj. */
export function sembrarEnfriamiento({ cola = [], confirmados = [], clientId, ahora = Date.now() } = {}) {
  const vistos = {}
  const mismaUnidad = (c) => c != null && String(c) === String(clientId)
  const anotar = (id, evento, proceso) => {
    if (!id || !Number.isFinite(proceso)) return
    const p = Math.min(proceso, ahora)
    const e = Number.isFinite(evento) ? evento : p
    const previo = vistos[id]
    vistos[id] = previo
      ? { evento: Math.max(previo.evento, e), proceso: Math.max(previo.proceso, p) }
      : { evento: e, proceso: p }
  }
  for (const i of cola || []) {
    const c = i?.cobro
    if (!c || i.resuelta || c.method !== 'external_device' || !mismaUnidad(c.client_id)) continue
    anotar(String(c.identifier ?? ''), Date.parse(i.local?.ocurrido_en ?? ''), Date.parse(c.captured_at ?? ''))
  }
  for (const k of confirmados || []) {
    if (!k || k.metodo !== 'external_device' || !mismaUnidad(k.client_id)) continue
    const proceso = Date.parse(k.resultado?.timestamp ?? '')
    anotar(String(k.identificador ?? ''), Date.parse(k.ocurrido_en ?? ''),
      Number.isFinite(proceso) ? proceso : Number(k.en))
  }
  return vistos
}

/* La espera de la HUELLA reconstruida al arrancar, con lo mismo que usa el
   aparato: pendientes de la cola y cobros que la central confirmó (29-sep-2026).
   🚨 Sin esto un F5 borraba la espera y la misma persona cobraba otra vez en
   local dentro del minuto; la central lo rechazaba al subir como "Compra
   duplicada" (P8, 28-sep, fila 384): comida servida sin cobro.
   ⛔ Función APARTE de sembrarEnfriamiento a propósito: esa es del aparato y no
   se toca. La huella tiene UN reloj (el de la laptop), así que devuelve
   { empleadoId: hora del cobro }, el mismo formato que `vistos` de la huella.
   Solo lo aprobado cuenta, solo `biometric` y solo esta unidad. */
export function sembrarEsperaHuella({ cola = [], confirmados = [], clientId, ahora = Date.now() } = {}) {
  const vistos = {}
  const mismaUnidad = (c) => c != null && String(c) === String(clientId)
  const anotar = (id, hora) => {
    if (!id || !Number.isFinite(hora)) return
    const h = Math.min(hora, ahora)   // una hora futura no alarga la espera
    vistos[id] = Math.max(vistos[id] ?? -Infinity, h)
  }
  for (const i of cola || []) {
    const c = i?.cobro
    if (!c || i.resuelta || c.method !== 'biometric' || !mismaUnidad(c.client_id)) continue
    anotar(String(c.identifier ?? ''), Date.parse(c.captured_at ?? ''))
  }
  for (const k of confirmados || []) {
    if (!k || k.metodo !== 'biometric' || !mismaUnidad(k.client_id)) continue
    if (k.resultado?.status && k.resultado.status !== 'approved') continue
    const hora = Date.parse(k.resultado?.timestamp ?? '')
    anotar(String(k.identificador ?? ''), Number.isFinite(hora) ? hora : Number(k.en))
  }
  return vistos
}

/* El aviso de espera, con la hora en que deja de valer (`vence`).
   🚨 Sin `vence` el aviso se quedaba en pantalla para siempre: minutos después
   seguía diciendo "espera 54 s" y se leía como que había que esperar. */
export const avisoEnfriamiento = (frio, ahora = Date.now()) => ({
  status: 'rejected',
  reason: motivoEnfriamiento(frio.esperaSeg),
  vence: ahora + frio.esperaSeg * 1000,
})

/* Cuánto falta para quitar el aviso; null si no es un aviso de espera. */
export const msParaLimpiar = (result, ahora = Date.now()) =>
  Number.isFinite(result?.vence) ? Math.max(0, result.vence - ahora) : null

/* ¿Se quita el aviso "Sin conexión con la central" de la huella? (28-sep-2026)
   Se quedaba en pantalla con la red ya de vuelta, hasta el siguiente dedo o un
   F5, contradiciendo la etiqueta de arriba.
   🚨 Solo en la TRANSICIÓN caída → de vuelta, no con "hay enlace": el sondeo
   corre cada 20 s, así que el aviso puede salir antes de que el Scanner sepa
   que la red se cayó. Con "hay enlace" se borraría al instante, sin leerse.
   Y solo lo marcado `sinRed`: un cobro o un rechazo nunca se quitan por esto. */
export const quitarAlVolverRed = (habiaEnlace, hayEnlace, result) =>
  habiaEnlace === false && hayEnlace === true && result?.sinRed === true

/* ¿Este resultado pone a la persona en enfriamiento?
   🚨 SOLO un cobro APROBADO. El facial enfriaba cualquier resultado, y a un
   empleado que ya había usado su comida el siguiente evento le decía "Compra ya
   registrada — espera N s" encima de "Límite diario alcanzado": un mensaje
   FALSO —no se registró nada— que el negocio pidió corregir (23-sep-2026). La
   huella ya lo hacía bien; ahora las dos leen esta misma regla.
   Un rechazo (límite, inactivo, fuera de horario, no autorizado) o un error NO
   enfría: el siguiente evento se vuelve a consultar y la central repite su
   motivo, que es el que la persona tiene que leer.
   ⚠️ Un `duplicada` aprobado SÍ enfría: ese cobro existe. */
export const enfriaTrasCobro = (resultado) => resultado?.status === 'approved'

/* Clave del INTENTO, para que un reintento no cobre dos veces. Se conserva
   solo tras un fallo de RED y por poco tiempo: pasada la ventana, que la misma
   persona vuelva a pasar es una comida nueva, y reusar la clave le devolvería
   el cobro anterior dejándola sin comer. */
export function claveDeIntento(previo, { id, metodo }, ahora = Date.now()) {
  if (previo && previo.id === id && previo.metodo === metodo &&
      ahora - previo.ts < VENTANA_REINTENTO) return previo.clave
  return nuevaClave()
}

/* ¿Este resultado se le anuncia a quien está enfrente?
   🚨 En el camino del APARATO un `duplicada` es, por construcción, el REPLAY de
   un evento ya anunciado: el cursor vive en memoria (`useRef(1)`) y un arranque
   en frío relee los últimos MAX_ANTIGUEDAD_MS. (Desde el 25-sep el cursor sobrevive
   al F5 —utils/cursorLector.js—; esto sigue aplicando al arranque de verdad y
   cuando lo guardado se descarta.) Reproducido el 21-sep-2026:
   recargar la pestaña dentro del minuto siguiente a un cobro lo saca en pantalla
   sin nadie enfrente, y en una unidad con `print_ticket = 1` además REIMPRIME el
   ticket — `useImpresionTicket` cuelga de `result` y no mira `duplicada`.
   ⛔ NO vale para el número tecleado: ahí `claveDeIntento` (arriba) reusa la
   clave A PROPÓSITO tras un fallo de red, y el cajero SÍ tiene que leer que ya
   estaba registrado, o teclea de nuevo creyendo que no cobró.
   🔑 El cobro se MANDA igual: es lo que recupera un evento que la pestaña no
   alcanzó a cobrar antes de caerse. Lo que se calla es el anuncio. */
export const anunciaResultado = (resultado) => !resultado?.duplicada

/* Sin red, ¿esta clave ya se cobró? Devuelve lo que contestaría la central
   —el cobro ORIGINAL, con su hora, marcado `duplicada`— o null si es nueva.

   🔑 Es lo que hace que `anunciaResultado` calle el replay también sin red. Sin
   esto, el camino local no sabía que el evento ya se había cobrado, lo
   aprobaba como nuevo, lo encolaba y lo anunciaba (23-sep-2026).
   - `confirmado`: la central ya lo registró (utils/clavesRecientes.js).
   - `enCola`: se cobró sin red y espera subir. Sigue siendo `local`.
   ⚠️ Un renglón que la central RECHAZÓ se contesta como rechazo, no como
   aprobado: decir "ya estaba registrado" de un cobro que no se registró es
   exactamente la mentira que la cola existe para evitar. */
/* ¿En qué quedó, al subir la cola, el cobro sin red que está en pantalla?
   🚨 La tarjeta verde decía "Se enviará cuando vuelva la red" aunque la cola ya
   hubiera subido, y si la central lo rechazaba quedaba abajo contradiciendo al
   aviso rojo de arriba (reportado el 24-sep-2026).
   Devuelve null (no es un cobro local), 'pendiente', 'subido' o 'rechazado'.
   ⚠️ Se DERIVA al pintar; el `result` NO se reemplaza: la auto-impresión cuelga
   de `result` (useImpresionTicket) y cambiarlo reimprimiría el ticket.
   `resueltas` = { [clave]: 'subido' | 'rechazado' }, lo que vio subir la cola. */
export function envioDelCobro(result, resueltas = {}) {
  if (!result?.local || !result.clave) return null
  return resueltas[result.clave] || 'pendiente'
}

export function repetidoSinRed({ clave, confirmado, enCola } = {}) {
  if (confirmado) return { status: 'approved', ...confirmado.resultado, clave, duplicada: true }
  if (!enCola) return null
  if (enCola.resuelta) {
    return { status: 'rejected', reason: enCola.motivo || 'La central no aceptó el cobro', clave, duplicada: true }
  }
  return {
    status: 'approved', ...enCola.local, timestamp: enCola.cobro?.captured_at,
    local: true, clave, duplicada: true,
  }
}

/* ── EL COBRO, de punta a punta ──────────────────────────────────────────
   Mandarlo a la central y, si la central no llegó a procesarlo, decidirlo con
   la copia local y encolarlo.

   🔑 Recibe `enviar` y `cobrarSinRed` por PARÁMETRO, igual que `colaCobros.js`
   recibe su almacén: así se prueba sin axios, sin IndexedDB y sin React. No
   toca estado de pantalla — solo devuelve qué mostrar. */
/* `alConfirmar(clave, resultado)`: avisa cuando la CENTRAL aprobó, para que el
   kiosco recuerde la clave por si el lector la vuelve a entregar sin red. Ver
   utils/clavesRecientes.js. Opcional, y si falla no toca el cobro. */
/* `ocurridoEn` (opcional, solo el aparato): la hora del lector del evento. NO
   viaja a la central; sirve para reconstruir la espera tras un reinicio. */
export async function registrarCobro({
  id, metodo, clientId, clave, empleadoId, ocurridoEn,
  enviar, cobrarSinRed, alConfirmar, ahora = Date.now,
}) {
  const intento = { clave, id, metodo, ts: ahora() }
  const falla = (e, conservarClave) => ({
    resultado: { status: 'error', reason: mensajeDeFallo(e) },
    alcanzoCentral: !conservarClave,
    claveAConservar: conservarClave ? intento : null,
  })

  let e
  try {
    const data = await enviar({
      identifier: id, method: metodo,
      client_id: clientId, client_request_id: clave,
    })
    /* Solo lo APROBADO: un rechazo no se cobró, y recordarlo haría que el
       replay sin red contestara "ya estaba registrado" de algo que no lo está. */
    if (data?.status === 'approved') {
      try { alConfirmar?.(clave, data, { id, metodo, ocurridoEn }) } catch { /* recordar es un extra */ }
    }
    return { resultado: data, alcanzoCentral: true, claveAConservar: null }
  } catch (err) {
    /* 🚨 Un rechazo de negocio NO entra aquí: el cobro contesta 200 con
       `{status:'rejected'}`. Lo que llega es que algo impidió resolverlo. */
    if (!centralNoRespondio(err)) return falla(err, false)
    e = err
  }

  /* La central no llegó a procesar el cobro (sin red, timeout, o un 502/503/504
     de puerta de enlace). Se decide con la copia local y se encola con la MISMA
     clave: si la petición sí había llegado, al sincronizar la central devuelve
     ese cobro en vez de duplicarlo. */
  let local = null
  try {
    local = await cobrarSinRed({ identifier: id, method: metodo, clave, empleadoId, ocurridoEn })
  } catch {
    /* Que falle el camino local no puede tragarse el cobro en silencio: se
       reporta el fallo de red y se CONSERVA la clave, que es lo que permite
       reintentar sin duplicar. */
  }

  // 🚨 Sin copia NO se inventa un cobro: aprobar sin base sería peor que no cobrar
  return local
    ? { resultado: local, alcanzoCentral: false, claveAConservar: null }
    : falla(e, true)
}
