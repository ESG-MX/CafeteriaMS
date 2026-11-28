/* El PUENTE DEL LECTOR visto desde el navegador: dónde vive y cómo se lee su
   respuesta. Las reglas están aquí —puras y probadas— y la plomería en
   `hooks/usePuenteLector.js`, porque `vitest` corre en `node` sin DOM.

   El puente es el proceso local que habla con la terminal biométrica de red.
   Existe porque el navegador NO puede: página HTTPS → dispositivo HTTP es
   contenido mixto bloqueado, el aparato pide digest y no manda CORS. Es el
   mismo motivo por el que existen QZ Tray y el servicio de DigitalPersona.
   Ver COBRO-FACIAL.md → Propuesta: el puente local. */

/* ⚠️ Fijo, igual en todas las unidades: es lo que permite que el puente se
   instale idéntico en cada kiosco. Si algún día tiene que ser configurable,
   que sea por unidad y NO por máquina — un valor por máquina es exactamente el
   `config.json` por kiosco que este diseño quitó. */
export const PUERTO_PUENTE = 9123
export const URL_PUENTE = `http://127.0.0.1:${PUERTO_PUENTE}`

/* 🚨 Los cuatro fallos TIENEN que distinguirse: cada uno manda a revisar una
   máquina distinta. Un mensaje único manda a la equivocada, que es la lección
   de `nbisNoCargo` y la del 502 de Azure, ya documentadas en CLAUDE.md. */
export const LECTOR = Object.freeze({
  sinConfig:  'sin-config',    // en CafeteriaMS no hay aparato dado de alta
  sinDatos:   'sin-datos',     // CafeteriaMS no contestó a qué aparato hablarle
  sinPuente:  'sin-puente',    // el puente no corre en esta máquina
  credencial: 'credencial',    // el puente llegó al aparato y lo rechazó
  sinLector:  'sin-lector',    // el puente no alcanza al aparato
  sinClave:   'sin-clave',     // sin enlace Y el puente perdió el lector
  listo:      'listo',
})

export const MENSAJE_LECTOR = Object.freeze({
  [LECTOR.sinConfig]:  'Esta unidad no tiene lector configurado',
  [LECTOR.sinDatos]:   'CafeteriaMS no respondió la configuración del lector',
  [LECTOR.sinPuente]:  'Puente del lector no conectado — revisa que esté corriendo en esta máquina',
  [LECTOR.credencial]: 'El lector rechazó las credenciales — la contraseña del aparato cambió',
  [LECTOR.sinLector]:  'El puente no alcanza al lector',
  /* 🚨 Dice la SALIDA, no solo el problema. Es el único estado del que no se
     puede salir desde el kiosco: hay que esperar el enlace. Sin la segunda
     mitad de la frase, el cajero se queda mirando un error accionable por
     nadie — la lección de `nbisNoCargo`.
     ⛔ NO promete el cobro por número (23-sep-2026): decía "cobra por número"
     y en Demo Company D —solo `external_device`— salía encima del aviso "esta unidad no
     tiene otro método de cobro habilitado". Si la unidad sí tiene el número, el
     panel ya abre el respaldo por su cuenta (`respaldoTecleado`); decirlo aquí
     solo puede contradecirlo.
     🔑 Y dice que está DETENIDO: el lector sigue poniendo luz verde, y las caras
     de más de 2 min antes de que vuelva la red no se recuperan. Quien lo lea
     tiene que saber que ahora mismo no se está registrando nada. */
  [LECTOR.sinClave]:   'Sin enlace y el puente perdió el lector — el cobro por la terminal está detenido hasta que vuelva la red',
  /* Genérico: no se sabe todavía qué cobra la unidad. Con la configuración a
     la mano el panel usa `pedidoAlComensal(minors)`, que dice rostro o dedo. */
  [LECTOR.listo]:      'Acerca tu rostro o coloca tu dedo en el lector',
})

/* 🚨 `sinDatos` se agregó el 20-sep-2026 tras verlo fallar: al probarlo, lo que
   fallaba era el endpoint de CafeteriaMS —el servidor no se había reiniciado con la
   ruta nueva— y la pantalla decía "puente no conectado", mandando a revisar un
   proceso local que estaba corriendo perfectamente. Son DOS servidores
   distintos: la central por internet y el puente en esta máquina. Confundirlos
   es el mismo error que ya costó una tarde con `nbisNoCargo` y con el 502 de
   Azure — y lo cometí escribiendo justo el archivo que existe para evitarlo. */

/* Qué hacer con cada estado. Solo `listo` cobra; los demás mandan al respaldo.
   🔑 Es lo que evita el peor modo de falla de este método: el aparato pone su
   luz verde, la persona se va convencida de que comió, y en CafeteriaMS no pasó nada.
   Con facial NADIE mira el kiosco, así que quedarse en una pestaña muerta no
   lo nota ninguna persona — a diferencia del número tecleado, donde hay
   alguien enfrente que ve el error. */
export const lectorListo = (estado) => estado === LECTOR.listo

/* ¿Se le ofrece al cajero teclear el número, y cómo?

   🚨 El respaldo vive DENTRO de esta pantalla, no en otra pestaña. Con la
   terminal externa nadie mira el kiosco, así que mandar a cambiar de pestaña
   —o cambiarla solo— deja a la terminal en un sitio del que no vuelve cuando
   el lector se recupera. En una sola página ese problema no existe.

   Y teclear es EXCEPCIONAL: pasa cuando el lector dejó de registrar. Por eso
   no se muestra igual siempre:
     · 'abierto'  — el campo se ve siempre, con el lector sano o no (oct-2026)
     · 'oculto'   — todavía no se sabe, o la unidad no tiene número habilitado

   ⚠️ 'oculto' mientras se comprueba: pintar el respaldo antes de saber si el
   lector sirve sugiere que algo falla cuando puede estar perfecto. */
export function respaldoTecleado({ estado, hayRespaldo } = {}) {
  if (!hayRespaldo) return 'oculto'
  if (estado === null || estado === undefined) return 'oculto'
  /* Oct-2026 (Demo Company D): también abierto con el lector sano. Quien opera CafeteriaMS debe
     poder cobrar a alguien sin rostro enrolado sin buscar un enlace. */
  return 'abierto'
}

/* En qué estado está la cadena kiosco → puente → aparato.
   ⚠️ El orden de las preguntas es la regla, no un detalle: si la unidad no
   tiene aparato dado de alta, da igual cómo esté el puente — lo que hay que
   hacer es darlo de alta en CafeteriaMS, y anunciar "el puente no responde" mandaría a
   revisar una máquina que puede estar perfecta. */
export function estadoDelLector({ hayAparato, puenteRespondio, dispositivoOk, motivo } = {}) {
  if (!hayAparato) return LECTOR.sinConfig
  if (!puenteRespondio) return LECTOR.sinPuente
  if (dispositivoOk) return LECTOR.listo
  return motivo === 'auth' ? LECTOR.credencial : LECTOR.sinLector
}

/* Cuántos ciclos seguidos tienen que fallar antes de anunciarlo.
   🚨 El arranque en frío encadena hasta 5 páginas × 2 peticiones digest = 10
   viajes al lector en una sola llamada, y ahí es donde el aparato tropieza:
   medido el 22-sep-2026 en pruebas, un 502 suelto que el ciclo siguiente ya no
   tuvo. Anunciarlo dejaba la pantalla ~10 s diciendo "no se puede cobrar" por
   algo que se curó solo.
   ⚠️ Lo que se concede es un ciclo de "listo" de más cuando el lector muere de
   verdad. No se pierde ningún cobro —los eventos esperan en el log del aparato
   y se recogen al reanudar, dentro de la ventana de 2 min—; lo que se retrasa
   es que se ofrezca el respaldo tecleado.
   ⛔ Subirlo de 2 empieza a TAPAR un lector muerto, y con facial nadie mira el
   kiosco. 2 es el mínimo que absorbe un tropiezo. */
export const TOLERANCIA_FALLOS = 2

/* Qué falló, según lo que respondió el puente.

   🚨 El código HTTP ya viajaba en el error y no se miraba: TODO lo que no era
   409 se anunciaba como "el puente no está corriendo". Un 502 significa lo
   contrario —el puente corre y contestó; quien no respondió es el LECTOR— así
   que mandaba a revisar la máquina del kiosco teniendo el problema en el
   aparato o en la red de la unidad. Es el pecado que este archivo existe para
   evitar, cometido en el único sitio que no pasaba por `estadoDelLector`.

   ⚠️ El 409 ("el puente no tiene lector configurado") no es exactamente "no lo
   alcanza", pero se conserva como estaba: se cura solo al ciclo siguiente —con
   contraseña vuelve `/config`, sin ella se llega a `sinClave`— y cambiarlo
   movería comportamiento que no está roto.

   ⚠️ 403 y 404 caen en el default a propósito: el puente responde pero no nos
   habla (origen no permitido, versión vieja sin la ruta). Eso se arregla en
   esta máquina, así que `sinPuente` es el destino correcto. Y un `fetch` que
   falla de verdad no trae `http`, que es el caso original. */
export function estadoDeFallo(http) {
  if (http === 401) return LECTOR.credencial
  if (http === 409) return LECTOR.sinLector
  if (http === 502) return LECTOR.sinLector
  return LECTOR.sinPuente
}

/* ¿Con qué aparato trabaja el kiosco, y con cuánta autoridad?

   🚨 EL CASO QUE ESTO RESUELVE: recargar la pestaña durante un corte. La
   contraseña del lector se pide a CafeteriaMS y vive SOLO en memoria del navegador (el
   puente la guarda además cifrada desde el 1-oct-2026, ver boveda.js), así que un F5 sin
   enlace la perdía y el facial quedaba muerto todo el corte (`sinDatos`) —
   mientras el aparato seguía poniendo su luz verde y la gente se iba creyendo
   que había comido. El corte CON la pestaña abierta nunca tuvo el problema: ahí
   el aparato ya estaba en memoria. Reproducido el 21 y 22-sep-2026.

   🔑 La salida no es guardar la contraseña en el disco del kiosco —es la cuenta
   `admin` del lector: abre enrolar, borrar y la puerta— sino notar que el PUENTE
   ya la tiene en su propia memoria y que un F5 no lo toca. El navegador solo
   necesita saber a qué aparato corresponde, y eso ya viaja en la copia local.

   ⚠️ DECISIÓN DE NEGOCIO (22-sep-2026, Juan): con CafeteriaMS caído se cobra con el
   lector que el puente ya tiene configurado, sin poder confirmarlo contra CafeteriaMS.
   Lo que se concede: si alguien reconfigurara el puente hacia otro aparato, el
   kiosco lo seguiría durante el corte. Lo acotan que el puente solo escucha en
   127.0.0.1 y solo acepta orígenes de CafeteriaMS, y que la traducción a empleado la
   sigue haciendo la copia de ESTA unidad — un consecutivo ajeno no casa con
   nadie y el cobro se rechaza.

   `provisional` = esta configuración salió de la copia, no de CafeteriaMS. Quien la use
   debe volver a pedirle el aparato a CafeteriaMS en cuanto pueda: sin eso el kiosco se
   queda sin contraseña toda la sesión y no podría reconfigurar el puente si el
   puente se reinicia. */
export function aparatoAUsar({ deCMS, deCopia, respondioCMS } = {}) {
  if (deCMS) return { aparato: deCMS, provisional: false }
  /* 🚨 CafeteriaMS CONTESTÓ Y DIJO QUE NO HAY APARATO: eso es autoridad, no ausencia de
     datos, y el respaldo NO aplica. Sin esta línea, dar de baja el lector de una
     unidad en Configuración no apagaría el cobro por rostro: el kiosco seguiría
     cobrando con el aparato de su copia hasta que esta se refresque —hasta media
     hora—, y el `provisional` haría que reintentara para siempre. El respaldo
     existe para cuando NO se sabe, no para contradecir lo que se sabe. */
  if (respondioCMS) return { aparato: null, provisional: false }
  if (!sirveDeRespaldo(deCopia)) return { aparato: null, provisional: false }
  /* Se arma campo por campo, sin esparcir la copia: así no hay forma de que un
     día aparezca ahí una `clave` y el kiosco crea que puede configurar el
     puente con ella. La copia NUNCA trae la contraseña, a propósito. */
  return {
    aparato: {
      tipo: deCopia.tipo, ip: deCopia.ip, puerto: deCopia.puerto,
      usuario: deCopia.usuario, minors: deCopia.minors,
    },
    provisional: true,
  }
}

/* 🚨 `minors` es OBLIGATORIO, y no por completitud: es lo que dice qué evento
   del aparato cuenta como cobro. Sin él, `cobrablesDe` cae al default 75
   (rostro) y una unidad que cobre por HUELLA con el mismo equipo —'38', el caso
   de Demo Company B— dejaría de cobrar sin que nada lo avise. Antes que adivinar, no se
   usa el respaldo: el respaldo tecleado queda a un clic y eso sí se nota. */
const sirveDeRespaldo = (d) =>
  Boolean(d && d.ip && d.usuario && d.minors)

/* `beginSerialNo` es INCLUSIVO en el aparato, así que se pide "el último visto
   + 1". La regla de cuál es ese último vive en `eventosLector.js`
   (`siguienteCursor`, que toma el MÁXIMO y no el último de la lista).

   🚨 Devuelve la RUTA, no la URL completa. Nació devolviendo la URL con el
   origen dentro y el hook —que ya antepone `URL_PUENTE`— lo duplicaba:
   `http://127.0.0.1:9123http://127.0.0.1:9123/eventos?desde=1`. `fetch` truena
   con eso ANTES de tocar la red, así que no aparecía ni en la pestaña Network:
   se veía como "el puente no responde" mientras `/config` contestaba 200 al
   lado. Costó una sesión de pruebas encontrarlo. La prueba de abajo lo fija. */
export const rutaEventos = (cursor) => `/eventos?desde=${Math.max(1, cursor | 0)}`
