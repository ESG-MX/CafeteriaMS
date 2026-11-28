import { useEffect, useRef, useState } from 'react'
import api from '../api'
import {
  getBiometricService, BIO_STATUS, QUALITY_HINTS, identifyFingerprint, precargarNbis,
} from '../utils/biometric'
import {
  guardarPlantillas, leerPlantillas, plantillasFrescas, antiguedadPlantillasDias,
  fuenteDePlantillas,
} from '../utils/copiaLocal'
import { mensajeDeFallo, centralNoRespondio, MENSAJE_SIN_RED } from '../utils/conexion'
import { enfriamiento, enfriaTrasCobro, inicioEnfriamiento, avisoEnfriamiento } from '../utils/cicloDeCobro'

/* Toda la plomería del lector DigitalPersona: conexión, espera del dedo,
   identificación contra las plantillas y el ciclo que lo mantiene armado.

   🔑 El COBRO no vive aquí: se recibe en `cobrar()`. Así este hook sabe de
   huellas y el ciclo de cobro sabe de cobros, y la terminal externa reusa el
   segundo sin arrastrar el primero.
   Ver COBRO-FACIAL.md → Prerrequisito: partir el Scanner. */

/* Corto para que un empleado recién enrolado cobre sin recargar; suficiente
   para no bajarlas en cada huella, que es lo que se hacía antes. */
const REFRESCO_PLANTILLAS = 5 * 60 * 1000

export default function useLectorHuella({ activo, clientId, hayEnlace, mostrar, cobrar, semilla }) {
  const [estado, setEstado] = useState(BIO_STATUS.DISCONNECTED)
  const [mensaje, setMensaje] = useState('')   // qué está haciendo el lector
  const [pista, setPista] = useState('')       // guía de colocación en vivo

  const gen = useRef(0)         // generación: invalida el ciclo al salir del modo
  const ocupado = useRef(false)
  const vistos = useRef({})     // { employeeId: timestamp } — enfriamiento por persona

  /* Plantillas en memoria. Pedirlas a la red EN CADA HUELLA era lo que hacía
     lento al lector con enlace malo, y sin enlace no funcionaba nada. */
  const plantillasRef = useRef(null)   // { clientId, lista, ts }

  /* Antigüedad de las plantillas, en días; `null` = nada que avisar.
     🚨 Envejecen igual que la copia: un kiosco semanas sin enlace identificaba
     contra un listado viejo, donde alguien dado de baja sigue cobrando. */
  const [plantillasViejas, setPlantillasViejas] = useState(null)

  /* 🚨 `cobrar` y `mostrar` SIEMPRE en su versión más reciente: el ciclo se
     arma una vez al entrar al modo y vive todo el turno, así que se quedaría con
     la copia de ese instante y cobraría contra la unidad anterior.
     ⛔ No van en las dependencias: reiniciarían el lector a media captura. */
  const cobrarRef = useRef(cobrar)
  const mostrarRef = useRef(mostrar)
  /* 🚨 Y `hayEnlace` por la misma razón: leído directo, el ciclo se quedaría
     con el valor de cuando se armó y nunca se enteraría del corte. */
  const hayEnlaceRef = useRef(hayEnlace)
  const semillaRef = useRef(semilla)
  useEffect(() => {
    cobrarRef.current = cobrar
    mostrarRef.current = mostrar
    hayEnlaceRef.current = hayEnlace
    semillaRef.current = semilla
  })

  /* Se baja al ABRIR la pestaña, no en el primer dedo: así un corte solo puede
     dejar muerto el biométrico durante los segundos del arranque.
     🚨 Solo con enlace. Intentarlo sin él envenena el module map del navegador,
     que cachea el fallo para todo el documento. */
  useEffect(() => {
    if (!activo || !hayEnlace) return
    precargarNbis().catch(() => { })   // si falla, lo dirá el primer cobro
  }, [activo, hayEnlace])

  /* Las guardadas, con su aviso de antigüedad. Lo usan los dos caminos: sin
     enlace de entrada, y con enlace cuando la descarga falla. */
  const usarGuardadas = (id, guardadas) => {
    plantillasRef.current = { clientId: id, lista: guardadas.lista, ts: Date.now() }
    setPlantillasViejas(plantillasFrescas(guardadas)
      ? null
      : Math.floor(antiguedadPlantillasDias(guardadas)))
    return guardadas.lista
  }

  /* Con enlace, red primero para que un enrolamiento nuevo entre pronto; si la
     descarga falla, las guardadas. Sin enlace, las guardadas directo — la regla
     vive en utils/copiaLocal.js → fuenteDePlantillas.
     🚨 Sin guardadas se LANZA el error de red: identificar contra una lista
     vacía diría "huella no reconocida" y mandaría a revisar el dedo. */
  const obtenerPlantillas = async (id) => {
    /* ⚠️ Recuerda de qué unidad son: identificar contra las plantillas de la
           anterior reconocería a quien no es. */
    const enMemoria = plantillasRef.current
    if (enMemoria && enMemoria.clientId === id &&
      Date.now() - enMemoria.ts < REFRESCO_PLANTILLAS) return enMemoria.lista

    const sinEnlace = !hayEnlaceRef.current
    const guardadasSinRed = sinEnlace ? leerPlantillas(id) : null   // leer solo si hace falta
    const fuente = fuenteDePlantillas({ hayEnlace: !sinEnlace, guardadas: guardadasSinRed })
    if (fuente === 'guardadas') return usarGuardadas(id, guardadasSinRed)
    if (fuente === 'ninguna')
      throw Object.assign(new Error(MENSAJE_SIN_RED), { sinPlantillasSinRed: true })

    try {
      const { data } = await api.get('/employees/biometric-templates', { params: { client_id: id } })
      plantillasRef.current = { clientId: id, lista: data, ts: Date.now() }
      guardarPlantillas(id, data)
      setPlantillasViejas(null)   // recién bajadas: no hay nada que avisar
      return data
    } catch (e) {
      const guardadas = leerPlantillas(id)
      if (!guardadas) throw e
      return usarGuardadas(id, guardadas)
    }
  }

  /* Detección automática continua: el lector queda siempre en espera y el
     empleado solo coloca el dedo, sin que el operador presione nada. */
  useEffect(() => {
    if (!activo) return
    const miGen = ++gen.current
    const svc = getBiometricService()
    const unsub = svc.onStatusChange(setEstado)
    const unsubQ = svc.onQuality(code => {
      // Guía de colocación mientras el empleado tiene el dedo en el lector
      setPista(code !== 0 ? (QUALITY_HINTS[code] ?? 'Reintenta') : '')
    })
    setEstado(svc.status)

    let rearme = null

    /* 🚨 La espera por persona se RECONSTRUYE al armar el ciclo: tras un F5 la
       memoria está vacía y la misma persona volvía a cobrar dentro del minuto.
       Se lanza una vez y el ciclo la ESPERA antes de revisar la espera del
       primer dedo. Si falla, se sigue con lo que haya (como antes).
       Ver cicloDeCobro.js → sembrarEsperaHuella. */
    const sembrado = (async () => {
      try {
        const v = await semillaRef.current?.()
        if (gen.current !== miGen || !v) return
        for (const [id, hora] of Object.entries(v))
          vistos.current[id] = Math.max(vistos.current[id] ?? 0, hora)
      } catch { /* sin almacén: la espera arranca vacía, como antes */ }
    })()

    const ciclo = async () => {
      if (gen.current !== miGen || ocupado.current) return
      ocupado.current = true
      let espera = 500   // pausa entre ciclos
      try {
        await svc.connect().catch(() => { })
        if (svc.status !== BIO_STATUS.READY) { espera = 2500; return }

        // Esperar el dedo (60 s por ciclo; al expirar simplemente reinicia)
        const liveWsq = await svc.capture(60_000)
        if (gen.current !== miGen) return

        setPista('')
        mostrarRef.current(null)
        setMensaje('Identificando...')

        const plantillas = await obtenerPlantillas(clientId)
        if (!plantillas.length) {
          mostrarRef.current({ status: 'rejected', reason: 'No hay empleados con huella registrada' })
          espera = 2500
          return
        }

        const empleadoId = await identifyFingerprint(liveWsq, plantillas, (hechas, total) => {
          setMensaje(`Identificando... (${hechas}/${total})`)
        })
        if (gen.current !== miGen) return

        if (!empleadoId) {
          mostrarRef.current({ status: 'rejected', reason: 'Huella no reconocida en esta empresa' })
          espera = 2500
          return
        }

        // Enfriamiento por persona — la regla vive en utils/cicloDeCobro.js
        await sembrado
        if (gen.current !== miGen) return
        const frio = enfriamiento(vistos.current, empleadoId)
        if (!frio.permitido) {
          mostrarRef.current(avisoEnfriamiento(frio))
          espera = 2500
          return
        }

        setMensaje('Registrando cobro...')
        const r = await cobrarRef.current(String(empleadoId))
        // Solo lo aprobado enfría: la misma regla que el facial (enfriaTrasCobro)
        if (enfriaTrasCobro(r?.resultado)) vistos.current[empleadoId] = inicioEnfriamiento(r.resultado)
        // Con el cobro resuelto, dar tiempo a retirar el dedo (evita doble lectura)
        espera = r?.alcanzoCentral ? 3000 : 2500
      } catch (e) {
        const msg = e?.message || ''
        /* 🚨 Se clasifica por ORIGEN, no por el TEXTO del mensaje.
           Por texto no se puede: el timeout de axios dice "timeout of 2500ms
           exceeded" y un regex con /timeout/ lo atrapaba ANTES de llegar a
           centralNoRespondio — la comida quedaba servida sin cobro local, sin
           cola y sin un solo aviso en pantalla.
           Al revés tampoco basta `!e.response`: un Error del LECTOR tampoco
           trae `response`, así que `esFalloDeRed` lo confundía con un corte y
           pintaba la central caída al expirar los 60 s del dedo.
           Un error del lector NUNCA pasó por axios: eso es lo que los separa. */
        const esDelLector = !e?.isAxiosError
        if (esDelLector && (e?.servicioCaido || /agotado|cancelada|desconectado/i.test(msg))) {
          /* Espera normal del lector, cancelación o lector/servicio caído:
             silencioso, el ciclo sigue. Del estado del lector habla el PANEL.
             🚨 `servicioCaido` (27-sep-2026): pintado como rechazo, la tarjeta
             roja "Servicio biométrico no disponible" se quedaba en pantalla con
             el lector ya recuperado —tras suspender el equipo— y mandaba a
             revisar un servicio que funcionaba. Mismo trato que el USB
             desconectado. */
          espera = 500
        } else if (e?.nbisNoCargo) {
          /* 🚨 No se puede reintentar: el navegador cachea el fallo de descarga
             para todo el documento. Se dice la salida REAL —recargar— y la
             alterna que sigue viva, en vez del mensaje genérico de red que
             manda a revisar un enlace que puede estar perfecto. */
          mostrarRef.current({
            status: 'error',
            reason: 'El comparador de huellas no se pudo cargar. Recarga la terminal (F5) ' +
              'o cobra por número de empleado mientras tanto.',
          })
          espera = 5000   // no insistir: sin recargar, cada intento da lo mismo
        } else if (!esDelLector && centralNoRespondio(e)) {
          /* ⚠️ La compuerta de origen va TAMBIÉN aquí, no solo arriba.
             `centralNoRespondio` pregunta `!e.response`, y eso lo cumple
             cualquier Error que no venga de axios — un TypeError del propio
             ciclo entraba por aquí y se anunciaba como "Sin conexión con la
             central", mandando a revisar una antena que está bien.

             🔑 Lo único que llega aquí es un fallo ANTERIOR al cobro: las
             plantillas no bajaron y no había guardadas. El cobro resuelve su
             propio camino local dentro de `registrarCobro`. Hay que decirlo:
             callar manda a revisar el dedo cuando el problema es la antena. */
          mostrarRef.current({ status: 'error', sinRed: true, reason: mensajeDeFallo(e) })
          espera = 2500
        } else if (e?.sinPlantillasSinRed) {
          /* El mismo caso que la rama anterior —sin red y sin guardadas—, pero
             detectado ANTES de intentar la red (fuenteDePlantillas). No viene de
             axios, así que sin esta rama caería abajo y se pintaría como
             rechazo. Mismo mensaje: para el cajero es lo mismo. */
          mostrarRef.current({ status: 'error', sinRed: true, reason: e.message })
          espera = 2500
        } else {
          mostrarRef.current({ status: 'rejected', reason: msg || 'Error en el lector' })
          espera = 2500
        }
      } finally {
        setMensaje('')
        setPista('')
        ocupado.current = false
        if (gen.current === miGen) rearme = setTimeout(ciclo, espera)
      }
    }

    ciclo()

    return () => {
      unsubQ()
      gen.current++            // invalida el ciclo en curso
      clearTimeout(rearme)
      svc.cancelCapture()
      unsub()
    }
  }, [activo, clientId])

  return { estado, mensaje, pista, ocupado, plantillasViejas }
}
