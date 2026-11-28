import { useEffect, useRef, useState } from 'react'
import api from '../api'
import {
  URL_PUENTE, rutaEventos, estadoDelLector, LECTOR, lectorListo, aparatoAUsar,
  estadoDeFallo, TOLERANCIA_FALLOS,
} from '../utils/puenteLector'
import { cobrablesDe, horaDelEvento } from '../utils/eventosLector'
import { enfriamientoFacial, enfriaTrasCobro, inicioEnfriamiento, avisoEnfriamiento } from '../utils/cicloDeCobro'
import {
  leerCursor, guardarCursor, borrarCursor, verificarCursor, anclaDe, reintentable, PAUSA_TRAS_ERROR_MS,
} from '../utils/cursorLector'
import {
  visibilidadInicial, alOcultar, fotoAlPedir, juzgarTanda, marcarCorte, quitarCorte, hayCorte,
} from '../utils/bloqueo'

/* Toda la plomería del PUENTE DEL LECTOR: pedirle a CafeteriaMS a qué aparato hablarle,
   configurarlo, sondear sus eventos y llevar el cursor.

   🔑 Aquí NO hay reglas. Qué cuenta como cobro, qué evento está rancio, dónde
   queda el cursor y su clave de idempotencia viven en `utils/eventosLector.js`;
   qué estado mostrar, en `utils/puenteLector.js`; el enfriamiento por persona,
   en `utils/cicloDeCobro.js`. Los tres son puros y probados — `vitest` corre en
   `node` y este archivo NO se puede probar. Si algo empieza a decidir aquí, va
   abajo. Es el mismo reparto que `useLectorHuella`.

   🔑 Y el COBRO tampoco vive aquí: se recibe en `cobrar()`, que es LA MISMA
   secuencia que usan el número tecleado y la huella (`registrarCobro`).
   Ver COBRO-FACIAL.md → Propuesta: el puente local. */

/* Cada cuánto se le pregunta al puente por eventos nuevos. Corto porque hay
   alguien parado enfrente esperando: el aparato ya puso su luz verde y la
   pantalla de CafeteriaMS todavía no dice nada. */
const SONDEO_MS = 1000

/* Cada cuánto se revisa que la cadena siga sana cuando NO lo está. Más espaciado
   que el sondeo: reintentar cada segundo contra un puente que no corre solo
   gasta el kiosco, y el diagnóstico no cambia. */
const REINTENTO_MS = 10_000

/* 🚨 El timeout del cliente tiene que ser MAYOR que el peor caso del puente, o
   el diagnóstico se invierte. El puente es local y contesta al instante, pero
   para responder `/config` primero le habla al APARATO, y `digest.js` aplica su
   timeout POR PETICIÓN haciendo DOS (el reto 401 y la autenticada): hasta 8 s
   con un lector que no responde.

   Con 3 s —como estaba— cualquier lector lento o inalcanzable se anunciaba como
   "el puente no está corriendo", mandando a revisar un proceso que estaba
   perfecto. Y lo peor: el puente, si se le deja terminar, devuelve
   `motivo: 'inalcanzable'`, que es el diagnóstico CORRECTO. El timeout corto no
   solo se equivocaba: tiraba la respuesta buena.

   `/eventos` va más holgado porque encadena hasta 5 páginas contra el aparato. */
const TIMEOUT_CONFIG = 12_000
const TIMEOUT_EVENTOS = 15_000

async function pedirAlPuente(ruta, opciones = {}, timeoutMs = TIMEOUT_CONFIG) {
  const ctrl = new AbortController()
  const corte = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const r = await fetch(`${URL_PUENTE}${ruta}`, { ...opciones, signal: ctrl.signal })
    if (!r.ok) throw Object.assign(new Error(`El puente respondió ${r.status}`), { http: r.status })
    return await r.json()
  } finally { clearTimeout(corte) }
}

export default function usePuenteLector({ activo, clientId, cobrar, mostrar, aparatoLocal, semilla }) {
  /* 🚨 `null` = TODAVÍA NO SE SABE, no "está mal". Con un estado de fallo por
     default, el respaldo automático del Scanner dispararía en el primer render
     —antes de preguntarle a nadie— y la pestaña de la terminal sería
     inseleccionable: se saldría sola cada vez que alguien la eligiera.
     Es la regla que CLAUDE.md documenta tres veces (Cocina, Comandas,
     Reportes): cuando la pantalla depende de una config que aún no llegó, el
     estado inicial va en null y no se decide nada hasta saber. */
  const [estado, setEstado] = useState(null)
  const [mensaje, setMensaje] = useState('')
  const [minors, setMinors] = useState(null)   // qué eventos cobra la unidad; null = no se sabe

  const gen = useRef(0)          // invalida el ciclo al salir del modo
  const ocupado = useRef(false)
  const cursor = useRef(1)       // `beginSerialNo` es inclusivo: se pide último+1
                                 // Sobrevive al F5 vía sessionStorage: ver cursorLector.js
  const vistos = useRef({})      // { external_employee_id: { evento, proceso } } — enfriamiento
  /* Hasta cuándo NO se guarda el cursor, tras un cobro que terminó en error.
     Ref y no variable del efecto: si el efecto se rearma (cambio de pestaña de
     método) la pausa debe seguir. Ver cursorLector.js → reintentable. */
  const sinGuardarHasta = useRef(0)
  /* Si CafeteriaMS está a la vista, y si falta la tanda de CORTE tras volver a verse.
     Lo registrado con CafeteriaMS oculto NO se cobra (decisión de negocio, 25-sep-2026):
     ver utils/bloqueo.js. Arranca con corte si la página abre oculta o si un F5
     interrumpió un corte. */
  const vis = useRef(null)
  if (!vis.current) vis.current = visibilidadInicial({
    oculto: typeof document !== 'undefined' && document.hidden, marca: hayCorte(),
  })

  /* 🚨 `cobrar` y `mostrar` SIEMPRE en su versión más reciente. El ciclo se arma
     una vez al entrar al modo y vive todo el turno; sin esto se quedaría con la
     copia que existía en ese instante — y `cobrar` cambia al cambiar de unidad,
     que sería cobrarle a la empresa anterior. Mismo cuidado que en
     `useLectorHuella`. ⛔ No van en las dependencias del efecto: reiniciarían el
     sondeo cada vez que se recrean. */
  const cobrarRef = useRef(cobrar)
  const mostrarRef = useRef(mostrar)
  /* El aparato que viaja en la copia local (sin contraseña). Va por ref y ⛔ NO
     en las dependencias: la copia se reemplaza entera cada media hora, y con
     ella cambiaría la identidad del objeto — el sondeo se reiniciaría solo. */
  const aparatoLocalRef = useRef(aparatoLocal)
  /* La reconstrucción de la espera. Por ref por lo mismo que `cobrar`: cambia
     con la unidad y no debe reiniciar el sondeo. */
  const semillaRef = useRef(semilla)
  useEffect(() => {
    cobrarRef.current = cobrar
    mostrarRef.current = mostrar
    aparatoLocalRef.current = aparatoLocal
    semillaRef.current = semilla
  })

  useEffect(() => {
    if (!activo || !clientId) return
    const miGen = ++gen.current
    let rearme = null
    let aparato = null            // { tipo, ip, puerto, usuario, clave, minors }
    let configurado = false
    /* El aparato salió de la copia local, no de CafeteriaMS: no trae contraseña. */
    let provisional = false
    /* Cuándo se le puede volver a preguntar a CafeteriaMS estando en provisional. El
       sondeo corre cada segundo y sin enlace eso sería un axios fallido por
       segundo, así que se espacia al mismo ritmo que el resto de reintentos. */
    let reintentoCMS = 0
    /* Fallos seguidos de la cadena. El primero no se anuncia: ver
       TOLERANCIA_FALLOS en utils/puenteLector.js. */
    let fallosSeguidos = 0
    /* El cursor guardado antes de un F5, pendiente de VERIFICAR contra el lector.
       Solo se busca en un arranque en frío (cursor en 1). Ver cursorLector.js. */
    let buscarGuardado = cursor.current === 1
    let restaurado = null
    /* 🚨 La espera por persona se RECONSTRUYE antes de procesar el primer
       evento de este arranque: tras un F5 la memoria está vacía y el lector
       relee 2 min. Ver cicloDeCobro.js → sembrarEnfriamiento. Se lanza una vez
       y el ciclo la espera; si falla, se sigue con lo que haya (como hoy). */
    const sembrado = (async () => {
      try {
        const v = await semillaRef.current?.()
        if (gen.current !== miGen || !v) return
        for (const [id, visto] of Object.entries(v)) {
          const previo = vistos.current[id]
          vistos.current[id] = previo
            ? { evento: Math.max(previo.evento, visto.evento), proceso: Math.max(previo.proceso, visto.proceso) }
            : visto
        }
      } catch { /* sin almacén: la espera arranca vacía, como antes */ }
    })()

    /* El aparato de ESTA unidad, con su credencial.
       🚨 En el NAVEGADOR vive SOLO en memoria: no se guarda ni en localStorage ni
       en la copia. Hoy esa credencial es la cuenta admin del lector —abre
       enrolar, borrar y la puerta—.
       Desde el 1-oct-2026 el PUENTE sí la guarda, cifrada con DPAPI (boveda.js),
       y la restaura al arrancar: así un equipo que arranca sin red sigue cobrando.
       Este código no cambió: solo ve que `/estado` ya trae el aparato.
       Ver COBRO-FACIAL.md → La bóveda. */
    const traerAparato = async () => {
      const r = await api.get('/cobro/dispositivo', { params: { client_id: clientId } })
      return r.status === 204 ? null : r.data
    }

    /* Le dice al puente a qué aparato hablarle. Hay que rehacerlo cuando el
       puente se reinicia SIN la bóveda (primera vez, o no pudo abrirla): no guarda
       cursor ni configuración propia, para que se instale idéntico en todas las
       unidades. */
    const configurar = async () => {
      const r = await pedirAlPuente('/config', {
        method: 'POST',
        /* `text/plain` para que sea una *simple request*. Aun así Edge 140+
           preflighta por Local Network Access y PIDE PERMISO al usuario: si lo
           deniegan, esto falla y la pantalla lo reporta como puente caído.
           Se preautoriza por política. Ver COBRO-FACIAL.md → El navegador PIDE PERMISO. */
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({
          tipo: aparato.tipo, ip: aparato.ip, puerto: aparato.puerto,
          usuario: aparato.usuario, clave: aparato.clave,
        }),
      })
      return r?.dispositivo
    }

    /* Lo que el puente YA tiene configurado, sin mandarle nada.
       🔑 Es la pieza que hace posible cobrar sin enlace tras un F5: el puente
       conserva el aparato —con su contraseña— mientras su proceso viva, y
       recargar la pestaña no lo toca. Devuelve la MISMA forma que `configurar`
       ({ ok, modelo } | { ok:false, motivo }), o null si perdió el lector, así
       que de aquí en adelante el diagnóstico es idéntico por los dos caminos.
       ⚠️ `/estado` es la única ruta que el puente responde sin lector. */
    const estadoDelPuente = async () => {
      const r = await pedirAlPuente('/estado')
      return r?.dispositivo
    }

    const ciclo = async () => {
      if (gen.current !== miGen || ocupado.current) return
      ocupado.current = true
      let espera = SONDEO_MS
      try {
        /* Se le pide a CafeteriaMS cuando no hay aparato, y también mientras el que
           tenemos sea PROVISIONAL —el de la copia, sin contraseña—. Sin ese
           reintento el kiosco se quedaría sin clave el resto de la sesión y no
           podría reconfigurar el puente si el puente se reinicia. */
        if (!aparato || (provisional && Date.now() >= reintentoCMS)) {
          reintentoCMS = Date.now() + REINTENTO_MS

          /* 🚨 El fallo de CafeteriaMS se separa del fallo del PUENTE. Son dos
             servidores distintos —la central por internet y un proceso en esta
             máquina— y se arreglan en lugares distintos. Sin este try/catch
             propio, un 404 de la central (el servidor sin reiniciar tras
             agregar la ruta) se anunciaba como "puente no conectado" y mandaba
             a revisar un proceso que estaba corriendo bien. Pasó al probarlo. */
          let deCMS = null
          let respondioCMS = false
          try {
            deCMS = await traerAparato()
            respondioCMS = true
          } catch { /* sin enlace: se intenta el respaldo de la copia */ }

          const elegido = aparatoAUsar({ deCMS, deCopia: aparatoLocalRef.current, respondioCMS })
          /* Volvió el enlace estando en provisional: ahora sí hay contraseña,
             así que se rehace la configuración del puente. */
          if (deCMS && provisional) configurado = false
          aparato = elegido.aparato
          provisional = elegido.provisional
          setMinors(aparato?.minors ?? null)   // solo para el texto del panel

          if (!aparato) {
            /* Distinguir importa: si CafeteriaMS contestó y dijo que no hay aparato, se
               da de alta en CafeteriaMS; si no contestó, lo que falta es el enlace —y
               esta terminal tampoco tiene copia con qué arreglárselas sola. */
            setEstado(respondioCMS ? LECTOR.sinConfig : LECTOR.sinDatos)
            espera = REINTENTO_MS
            return
          }
        }

        if (!configurado) {
          let disp
          try {
            /* Con el aparato provisional no hay contraseña que mandarle al
               puente: se le pregunta qué tiene ya configurado. */
            disp = provisional ? await estadoDelPuente() : await configurar()
          } catch {
            setEstado(LECTOR.sinPuente)         // el proceso local no contesta
            espera = REINTENTO_MS
            return
          }
          /* El puente corre pero se quedó sin lector —se reinició, o la máquina
             arrancó durante el corte— y esta terminal no tiene con qué
             reponérselo. Es el único estado del que el kiosco no puede salir
             solo: hay que esperar el enlace, y mientras tanto se cobra por
             número. Por eso NO se anuncia como `sinPuente`, que mandaría a
             revisar un proceso que está corriendo bien. */
          if (provisional && !disp) {
            setEstado(LECTOR.sinClave)
            espera = REINTENTO_MS
            return
          }
          const est = estadoDelLector({
            hayAparato: true, puenteRespondio: true,
            dispositivoOk: Boolean(disp?.ok), motivo: disp?.motivo,
          })
          setEstado(est)
          if (!lectorListo(est)) { espera = REINTENTO_MS; return }
          configurado = true
        }

        /* Los eventos desde el cursor. El puente encadena páginas solo.
           🚨 En un ARRANQUE EN FRÍO (sin cursor guardado que sirva) el cursor va
           en 1 y llega el día entero;
           no se cobra nada viejo porque `cobrablesDe` descarta lo de más de 2
           minutos. Esa es la regla que evita cobros fantasma al reconectar. */
        /* 🚨 Tras un F5 se retoma donde se quedó, no se releen los últimos 2 min
           (el aviso rojo sin nadie enfrente, 25-sep-2026). La primera petición va
           DESDE el último evento visto para comprobar que el lector sigue siendo
           el mismo y no reinició su contador. Ver cursorLector.js. */
        if (buscarGuardado) {
          buscarGuardado = false
          restaurado = leerCursor({ clientId, aparato })
          if (restaurado) cursor.current = restaurado.ancla.serial
        }
        /* Cómo estaba CafeteriaMS al PEDIR: la tanda se juzga contra esto al recibirla. */
        const foto = fotoAlPedir(vis.current, document.hidden)
        /* `lector.desfase_ms` = hora del lector − hora de esta máquina, medida por
           el puente (null/ausente = no se sabe → 0, como antes). Ver
           eventosLector.js → esRancio. */
        const { eventos, lector } = await pedirAlPuente(rutaEventos(cursor.current), {}, TIMEOUT_EVENTOS)
        if (gen.current !== miGen) return
        fallosSeguidos = 0          // la cadena completa respondió

        let lote = eventos
        if (restaurado) {
          const v = verificarCursor(eventos, restaurado)
          const guardado = restaurado
          restaurado = null
          if (!v.valido) {
            /* No es el lector de antes: se descarta y el siguiente ciclo arranca
               en frío, exactamente como antes de guardar el cursor. */
            borrarCursor()
            cursor.current = 1
            return
          }
          lote = v.eventos
          cursor.current = guardado.cursor
        }

        const { cobrables: todos, cursor: siguiente } =
          cobrablesDe(lote, { minor: aparato.minors, desfaseMs: lector?.desfase_ms })
        cursor.current = Math.max(cursor.current, siguiente)
        /* 🚨 Lo que el lector registró con CafeteriaMS OCULTO (equipo bloqueado, Edge
           minimizado o tapado) NO se cobra, no se anuncia y no imprime: nadie
           estaba viendo CafeteriaMS para autorizar esa comida. El cursor avanza igual,
           para que un F5 no lo vuelva a traer. Ver utils/bloqueo.js. */
        const juicio = juzgarTanda(vis.current, foto, { ocultoAhora: document.hidden, tamano: eventos.length })
        vis.current = juicio.visibilidad
        const cobrables = juicio.omitir ? [] : todos
        if (juicio.omitir && todos.length)
          console.info(`[lector] ${todos.length} registro(s) con CafeteriaMS oculto: no se cobran`)
        if (cobrables.length) await sembrado
        if (gen.current !== miGen) return

        for (const ev of cobrables) {
          if (gen.current !== miGen) return
          /* Enfriamiento por persona. El aparato dispara por cara detectada, no
             por intención de pagar: se midió ~1 evento cada 3 s con alguien
             parado enfrente.
             🚨 Con DOS relojes (cicloDeCobro.js → enfriamientoFacial): un evento
             releído tras un F5 se juzga con su propia hora, y así lo que la
             espera frenó en su momento sigue frenado. */
          const hora = horaDelEvento(ev)
          const frio = enfriamientoFacial(vistos.current[ev.external_employee_id], hora)
          if (!frio.permitido) {
            /* Solo se anuncia lo que sigue vigente AHORA —un evento viejo se
               frena en silencio— y los primeros segundos se callan para no
               tapar el comprobante. Ver cicloDeCobro.js → GRACIA_ANUNCIO_MS. */
            if (frio.anuncio && !frio.anuncio.reciente)
              mostrarRef.current(avisoEnfriamiento(frio.anuncio))
            continue
          }
          setMensaje('Registrando cobro...')
          /* 🚨 La clave de idempotencia la trae el EVENTO (`face:<serial>:<día>`),
             no se genera aquí: dos vueltas del sondeo sobre el mismo evento no
             deben cobrar dos veces. Y lleva la fecha dentro porque el `serialNo`
             es un contador local que se reinicia si se limpia el log o se
             reemplaza el aparato. Ver eventosLector.js → claveDelEvento. */
          const r = await cobrarRef.current({
            id: ev.external_employee_id, clave: ev.clave, ocurridoEn: new Date(hora).toISOString(),
          })
          /* 🚨 Un cobro que terminó en ERROR (500, sin copia, sesión vencida) se
             deja reintentable: se borra lo guardado y se deja de guardar 2 min,
             así un F5 o volver a entrar lo relee, como antes del cursor. Ver
             cursorLector.js → reintentable. */
          if (reintentable(r?.resultado)) {
            sinGuardarHasta.current = Date.now() + PAUSA_TRAS_ERROR_MS
            borrarCursor()
          }
          /* 🚨 Solo lo APROBADO enfría. Enfriar un rechazo hacía que el evento
             siguiente dijera "Compra ya registrada" de algo que no se registró,
             tapando el "Límite diario alcanzado" (23-sep-2026). Con el rechazo
             sin enfriar, cada evento se vuelve a consultar y la central repite
             su motivo. Ver cicloDeCobro.js → enfriaTrasCobro. */
          /* `proceso`: un cobro releído cuenta desde su hora original (ver
             inicioEnfriamiento). `evento`: la hora del lector de ESTE evento. */
          if (enfriaTrasCobro(r?.resultado))
            vistos.current[ev.external_employee_id] = { evento: hora, proceso: inicioEnfriamiento(r.resultado) }
        }
        /* 🚨 Se guarda DESPUÉS de procesar la tanda completa, nunca antes: un F5
           a media tanda debe releerla, y así un evento que no alcanzó a cobrarse
           se recupera (la idempotencia evita el doble cargo). */
        if (Date.now() >= sinGuardarHasta.current)
          guardarCursor({ clientId, aparato, cursor: cursor.current, ancla: anclaDe(lote) })
        /* La marca del corte se quita DESPUÉS de guardar el cursor: un F5 entre
           las dos releería lo del bloqueo sin saber que hay que omitirlo. */
        if (juicio.corte && !vis.current.pendiente) quitarCorte()
      } catch (e) {
        /* Cualquier fallo de la cadena vuelve a empezar por la configuración:
           el caso normal es que el puente se haya reiniciado y haya perdido el
           aparato, y entonces `/eventos` responde 409. */
        configurado = false
        fallosSeguidos++
        /* 🚨 El PRIMER tropiezo no se anuncia y se reintenta al ritmo normal
           (1 s). El arranque en frío dispara hasta 10 peticiones digest
           seguidas al lector y una puede fallar sola: el 22-sep-2026 un 502 en
           `desde=662` dejó la pantalla ~10 s diciendo "no se puede cobrar" por
           algo que el ciclo siguiente ya no tuvo. Del segundo en adelante sí se
           anuncia y se espacia. Ver TOLERANCIA_FALLOS. */
        if (fallosSeguidos >= TOLERANCIA_FALLOS) {
          /* 🚨 El código HTTP dice QUÉ máquina revisar y antes se ignoraba: un
             502 lo contesta el puente —o sea que está corriendo— y se anunciaba
             como "el puente no está conectado". Ver estadoDeFallo. */
          setEstado(estadoDeFallo(e?.http))
          espera = REINTENTO_MS
        }
      } finally {
        setMensaje('')
        ocupado.current = false
        if (gen.current === miGen) rearme = setTimeout(ciclo, espera)
      }
    }

    /* CafeteriaMS deja de verse: lo que llegue se omite y al volver hará falta un corte.
       Vuelve a verse: se revisa el lector AL INSTANTE —esa es la tanda de corte—
       en vez de esperar el turno del sondeo, que con la página oculta Edge
       espacia hasta un minuto. */
    const alCambiarVisibilidad = () => {
      if (gen.current !== miGen) return
      if (document.hidden) { vis.current = alOcultar(vis.current); marcarCorte(); return }
      clearTimeout(rearme)
      ciclo()
    }
    document.addEventListener('visibilitychange', alCambiarVisibilidad)

    ciclo()
    return () => {
      gen.current++
      clearTimeout(rearme)
      document.removeEventListener('visibilitychange', alCambiarVisibilidad)
    }
  }, [activo, clientId])

  /* Al salir del modo se olvida el diagnóstico: volver a entrar tiene que
     rehacer la cadena, no mostrar el estado de hace media hora — y vuelve a
     `null` para que el respaldo no dispare mientras se rehace. */
  useEffect(() => {
    if (!activo) { setEstado(null); setMensaje(''); setMinors(null) }
  }, [activo])

  return {
    estado, mensaje, ocupado, minors,
    listo: lectorListo(estado),
    /* Lo que el Scanner necesita para no decidir antes de tiempo: hasta que
       esto sea true, "no listo" significa "no se sabe", no "está roto". */
    sabido: estado !== null,
  }
}
