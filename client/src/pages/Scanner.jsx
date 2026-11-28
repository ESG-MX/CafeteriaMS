import { useState, useRef, useEffect, useCallback } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth, useKeepAlive } from '../context/AuthContext'
import useImpresionTicket from '../hooks/useImpresionTicket'
import useLectorHuella from '../hooks/useLectorHuella'
import usePuenteLector from '../hooks/usePuenteLector'
import useCobroLocal from '../hooks/useCobroLocal'
import { alHaberVersion, aplicarSiHay } from '../utils/actualizacion'
import { TIMEOUT_COBRO, ESTADOS } from '../utils/conexion'
import { registrarCobro, claveDeIntento, anunciaResultado, msParaLimpiar, quitarAlVolverRed } from '../utils/cicloDeCobro'
import { metodoInicial, metodoConRespaldo, pestanasVisibles } from '../utils/metodosCobro'
import { MENSAJE_LECTOR } from '../utils/puenteLector'
import { ocultaPrecioDeTicket } from '../utils/vales'
import { muestraPrecio, muestraPrecioEnTicket } from '../utils/precios'
import BarraEstado from './scanner/BarraEstado'
import AvisosTerminal from './scanner/AvisosTerminal'
import PanelFacial from './scanner/PanelFacial'
import PanelNumero from './scanner/PanelNumero'
import PanelHuella from './scanner/PanelHuella'
import ResultadoCobro from './scanner/ResultadoCobro'
import TicketTermico from './scanner/TicketTermico'
import useConexion from '../hooks/useConexion'

const METHOD_META = {
  employee_number: { icon: '🔢', label: 'Núm. Empleado', placeholder: 'Escribe el número de empleado...', inputLabel: 'Número de empleado' },
  biometric: { icon: '👆', label: 'Huella', placeholder: 'Pasa el dedo por el lector...', inputLabel: 'ID Biométrico' },
  /* Terminal externa de red: el aparato hace el cotejo y entrega una identidad
     ya resuelta. La ETIQUETA es genérica ("Terminal") porque el mismo aparato
     cobra por rostro, por huella o por las dos según la unidad; el texto que ve
     el comensal sí dice cuál (`pedidoAlComensal`). La LLAVE dice el mecanismo. */
  external_device: { icon: '🖥️', label: 'Terminal' },
}

export default function Scanner() {
  const { session, renovarAhora } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'

  const [methods, setMethods] = useState(null)   // null = todavía no se sabe
  const [activeMethod, setActive] = useState(null)
  const [identifier, setIdentifier] = useState('')
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [silentPrint, setSilentPrint] = useState(true)
  /* ¿Esta unidad entrega ticket? Arranca en null = todavía no se sabe, para no
     conectar QZ ni avisar de él en una unidad que no imprime. */
  const [imprimeTicket, setImprimeTicket] = useState(null)
  /* ¿El ticket impreso OMITE el precio? (dual simple). null = todavía no se sabe y, a petición del
     cliente, mientras no se sepa se OMITE: ver useImpresionTicket. */
  const [ocultaPrecio, setOcultaPrecio] = useState(null)
  // 'checking' | 'connected' | 'unavailable' | 'print-error' | 'fallback' | 'printed'
  /* Se enciende cuando un cobro no alcanzó la central. Complementa al sondeo:
     el sondeo dice cómo está el enlace, esto dice que un cobro CONCRETO no
     llegó — y eso es lo que el cajero necesita saber en el momento. */
  const [redCaida, setRedCaida] = useState(false)
  /* Estado permanente del enlace. Antes solo se sabía algo tras fallar un
     cobro; una unidad podía operar degradada durante días sin que nadie lo
     notara (el riesgo transversal: CafeteriaMS no tiene monitoreo). */
  const { estado: estadoRed, hayEnlace } = useConexion()

  /* 🚨 El rojo de un cobro fallido se APAGA cuando el sondeo confirma el
     enlace. La regla sigue siendo que un fallo concreto manda sobre una sonda
     vieja —es más reciente y más específico— pero solo hasta que una sonda
     responde DESPUÉS de ese fallo: a partir de ahí la vieja es la bandera.
     Sin esto, `redCaida` solo se apagaba con el siguiente cobro exitoso por
     número: la terminal anunciaba "los cobros no se están registrando" con la
     red ya de vuelta y la cola drenada, que es como un aviso deja de leerse. */
  useEffect(() => {
    if (estadoRed === ESTADOS.linea) setRedCaida(false)
  }, [estadoRed])
  const [showTicket, setShowTicket] = useState(false)
  const inputRef = useRef(null)

  // Intento del último cobro que falló por red. La regla: utils/cicloDeCobro.js
  const idemRef = useRef(null)   // { clave, id, metodo, ts }

  /* Cómo se manda un cobro. Se inyecta en `registrarCobro` para que la
     secuencia se pruebe sin axios.
     ⚠️ Timeout CORTO: si la central no contestó, seguir esperando no ayuda a
     nadie que esté formado. La caja recupera el control y sigue. */
  const enviarCobro = useCallback((cuerpo) =>
    api.post('/cobro/scan', cuerpo, { timeout: TIMEOUT_COBRO }).then(r => r.data), [])

  // super_admin puede seleccionar la empresa desde el scanner
  const [scanClientId, setScanClientId] = useState(session?.client_id || '')
  const [scanClientName, setScanClientName] = useState(session?.client_name || '')
  // Empresas para el selector de super_admin (el endpoint ya trae solo activas)
  const { clients: scanClients } = useClients({ habilitado: isSuperAdmin })

  /* Cobro sin red: la copia local decide y la cola guarda. Las reglas viven en
     utils/copiaLocal.js y utils/colaCobros.js; esto es solo el cableado. */
  const sinRed = useCobroLocal({ clientId: scanClientId, hayEnlace, antesDeSubir: renovarAhora })
  // En qué quedó el último cobro si fue sin red: null | pendiente | subido | rechazado
  const envioResultado = sinRed.envioDe(result)

  /* 🚨 El aviso "espera N s" se quita solo al vencer (24-sep-2026): se quedaba
     en pantalla minutos después y se leía como que había que seguir esperando.
     Solo lo traen los avisos de enfriamiento (`vence`), y se compara contra el
     MISMO resultado para no borrar uno que llegó después. No imprime: la
     auto-impresión solo reacciona a un cobro aprobado. */
  useEffect(() => {
    const ms = msParaLimpiar(result)
    if (ms === null) return
    const t = setTimeout(() => setResult(r => (r === result ? null : r)), ms)
    return () => clearTimeout(t)
  }, [result])

  /* El aviso "Sin conexión con la central" de la huella se quita al VOLVER la
     red (28-sep-2026). Reacciona solo al cambio del enlace, no al resultado: la
     regla es la transición caída → de vuelta (ver cicloDeCobro.js →
     quitarAlVolverRed). No imprime: la auto-impresión solo reacciona a un aprobado. */
  const habiaEnlaceRef = useRef(hayEnlace)
  useEffect(() => {
    const habia = habiaEnlaceRef.current
    habiaEnlaceRef.current = hayEnlace
    setResult(r => (quitarAlVolverRed(habia, hayEnlace, r) ? null : r))
  }, [hayEnlace])

  /* 🔑 EL ÚNICO camino de cobro de esta pantalla. Lo usan los dos métodos —el
     número tecleado y la huella— y es donde se enchufará la terminal externa:
     lo único que cambia entre ellos es de dónde sale el `id`.
     La secuencia vive en utils/cicloDeCobro.js con 24 pruebas; aquí queda solo
     lo que el ciclo no puede hacer por sí mismo, que es tocar la pantalla.
     ⚠️ Las tres cosas van juntas a propósito: mostrar el resultado sin mover la
     bandera dejaba el aviso de "sin conexión" encendido con la red de vuelta. */
  /* ⚠️ `clave` opcional. El número y la huella generan una clave por INTENTO
     (`claveDeIntento`), porque la identidad del intento nace en la terminal.
     La terminal externa la trae DENTRO del evento (`face:<serial>:<día>`): es
     lo que hace que dos vueltas del sondeo sobre el mismo evento no cobren dos
     veces. Ver eventosLector.js → claveDelEvento. */
  /* 🚨 UN COBRO A LA VEZ. Desde que el respaldo tecleado vive dentro del panel
     de la terminal, los dos caminos pueden dispararse a la vez: alguien teclea
     mientras el lector reconoce a otra persona. Sin serializar, el segundo pisa
     el `result` del primero — y como la impresión se dispara con el resultado,
     el ticket de quien tecleó se pierde. Encadenar no descarta nada: el segundo
     cobro espera su turno y los dos quedan registrados. */
  const hacerCobro = async ({ id, metodo, empleadoId, clave, ocurridoEn, silenciarReplay = false }) => {
    const r = await registrarCobro({
      id, metodo, empleadoId, clientId: scanClientId, ocurridoEn,
      clave: clave || claveDeIntento(idemRef.current, { id, metodo }),
      enviar: enviarCobro, cobrarSinRed: sinRed.cobrarSinRed,
      alConfirmar: sinRed.recordarConfirmado,
    })
    /* El replay del aparato no toca la pantalla, y por eso tampoco imprime: la
       auto-impresión cuelga de `result`. Ver cicloDeCobro.js → anunciaResultado.
       🚨 `setRedCaida` queda FUERA: el estado del enlace es real venga de donde
       venga el resultado, y meterlo dentro dejaría encendido el aviso de "sin
       conexión" con la red de vuelta. */
    if (!silenciarReplay || anunciaResultado(r.resultado)) setResult(r.resultado)
    setRedCaida(!r.alcanzoCentral)
    idemRef.current = r.claveAConservar
    return r
  }

  const enVuelo = useRef(Promise.resolve())

  const cobrarCon = useCallback(async (args) => {
    const turno = enVuelo.current.then(() => hacerCobro(args), () => hacerCobro(args))
    enVuelo.current = turno.catch(() => {})
    return turno
  }, [scanClientId, enviarCobro, sinRed.cobrarSinRed, sinRed.recordarConfirmado])

  /* Impresión del ticket: QZ Tray, su badge, y la auto-impresión al aprobarse.
     Todo en hooks/useImpresionTicket.js — aquí solo se conecta. */
  const impresion = useImpresionTicket({
    result, clientId: scanClientId,
    clientName: scanClientName || session?.client_name,
    imprimeTicket, silentPrint, ocultaPrecio,
  })
  const { qzDetail, badge } = impresion

  /* En qué pestaña amanece el kiosco: la regla vive en utils/metodosCobro.js
     porque no es el orden de la lista — un método con aparato gana siempre. */
  const aplicarMetodos = (lista) => {
    setMethods(lista)
    setActive(metodoInicial(lista))
  }

  /* Configuración de la pantalla: métodos de cobro e impresión.
     La red manda cuando contesta; el .catch NO es vacío — lo que falte lo
     cubre la copia local en el efecto de abajo. */
  useEffect(() => {
    if (!scanClientId) { setMethods(null); setActive(null); return }
    setOcultaPrecio(null)   // lo de otra unidad no vale
    api.get(`/clients/${scanClientId}/scan-methods`)
      .then(r => aplicarMetodos(r.data.filter(m => m.enabled)))
      .catch(() => { })
    api.get(`/clients/${scanClientId}`)
      .then(r => {
        setSilentPrint(r.data.silent_print !== 0)
        setImprimeTicket(r.data.print_ticket !== 0)
        setOcultaPrecio(ocultaPrecioDeTicket(r.data))
      })
      .catch(() => { })
  }, [scanClientId])

  /* 🚨 ARRANQUE SIN RED. Sin esto, una terminal que abre el día sin señal se
     queda sin ningún método y anuncia "no hay métodos de cobro habilitados",
     mandando a revisar la configuración de la empresa que está perfecta. Y con
     eso la copia local y la cola no sirven de nada: no hay dónde teclear.
     Solo rellena lo que la red no haya resuelto ya. */
  useEffect(() => {
    const copia = sinRed.copia
    if (!copia) return
    if (methods === null && copia.metodos) aplicarMetodos(copia.metodos)
    if (imprimeTicket === null && copia.impresion) {
      setSilentPrint(copia.impresion.silent_print !== 0)
      setImprimeTicket(copia.impresion.print_ticket !== 0)
    }
    // Sin red: los datos crudos de la unidad vienen en la copia (misma regla que con red)
    if (ocultaPrecio === null && copia.unidad) setOcultaPrecio(ocultaPrecioDeTicket(copia.unidad))
  }, [sinRed.copia, methods, imprimeTicket, ocultaPrecio])

  useEffect(() => {
    setIdentifier('')
    setResult(null)
    setTimeout(() => inputRef.current?.focus(), 50)
  }, [activeMethod])

  /* El lector de huella: conexión, espera del dedo, identificación y el ciclo
     que lo mantiene armado. Todo en hooks/useLectorHuella.js.
     🔑 El COBRO no vive ahí: se le pasa `cobrar`, que es LA MISMA secuencia
     que usa el número tecleado. Así el lector sabe de huellas y el ciclo de
     cobro sabe de cobros. */
  const lector = useLectorHuella({
    activo: activeMethod === 'biometric',
    clientId: scanClientId,
    hayEnlace,
    mostrar: setResult,
    cobrar: (idBio) => cobrarCon({ id: idBio, metodo: 'biometric', empleadoId: idBio }),
    /* La espera por persona reconstruida tras un F5. Función PROPIA de la huella:
       la del aparato (`semillaEnfriamiento`, abajo) no se toca. */
    semilla: sinRed.semillaHuella,
  })

  /* La terminal externa: el puente local trae el evento y el cobro es el MISMO
     `cobrarCon` que usan los otros dos métodos. Toda la plomería está en
     hooks/usePuenteLector.js y las reglas en utils/{puenteLector,eventosLector}.
     🚨 `id` es el consecutivo QUE ASIGNA EL APARATO, no el número de empleado:
     el servidor lo traduce por `external_employee_id` y nada más. */
  const puente = usePuenteLector({
    activo: activeMethod === 'external_device',
    clientId: scanClientId,
    mostrar: setResult,
    /* 🔑 El aparato que viaja en la copia local, SIN contraseña. Es lo que deja
       cobrar por rostro tras recargar la pestaña durante un corte: la clave la
       conserva el puente, que un F5 no toca. Ver utils/puenteLector.js →
       aparatoAUsar. */
    aparatoLocal: sinRed.copia?.dispositivo,
    /* 🚨 `silenciarReplay` va SOLO aquí. El respaldo tecleado que vive dentro
       del panel facial entra por `handleScan` con `employee_number`, y la huella
       por su propio hook: en esos dos un `duplicada` es un reintento legítimo
       que el cajero TIENE que ver. Ver cicloDeCobro.js → anunciaResultado. */
    cobrar: ({ id, clave, ocurridoEn }) =>
      cobrarCon({ id, metodo: 'external_device', clave, ocurridoEn, silenciarReplay: true }),
    /* La espera por persona reconstruida con lo guardado, antes de procesar el
       primer evento tras un arranque. Ver cicloDeCobro.js → sembrarEnfriamiento. */
    semilla: sinRed.semillaEnfriamiento,
  })

  /* 🚨 LA SESIÓN NO PUEDE CERRARSE A MEDIO SERVICIO. Con la terminal externa
     nadie toca el navegador —ese es el punto del método—, así que a los 30 min
     sin actividad humana el kiosco se iba al Login y el cobro moría en
     silencio: el lector seguía poniendo su luz verde y CafeteriaMS no registraba nada.

     🔑 La exención va del MÉTODO ACTIVO, no de la pantalla. `CLAUDE.md` dice
     que el Scanner NO se exenta porque "hay alguien parado enfrente que nota el
     Login", y eso es cierto tecleando o con la huella — y falso aquí. Al
     cambiarse a la pestaña de teclear la exención se pierde sola, que es lo
     correcto.
     ⚠️ Y va condicionada al ROL: al Scanner también entra el ADC, que es cuenta
     nominal y debe seguir cerrando normal. */
  useKeepAlive(session?.role === 'scanner' && activeMethod === 'external_device')

  /* 🚨 RESPALDO AUTOMÁTICO. Con la terminal externa nadie mira el kiosco —ese
     es el punto del método—, así que quedarse en una pestaña muerta puede
     durar un servicio entero: el aparato pone su luz verde, la gente se va
     creyendo que comió y en CafeteriaMS no se registró nada. Si el aparato no
     responde, la pestaña pasa sola al respaldo. La regla (y el caso de que NO
     haya respaldo) vive en utils/metodosCobro.js, con pruebas. */
  const respaldo = metodoConRespaldo(methods, {
    metodo: activeMethod,
    /* ⚠️ Mientras el hook no haya diagnosticado (`sabido`), se trata como
       LISTO: "todavía no se sabe" no es "está roto". Con `puente.listo` a
       secas, elegir la pestaña Facial la expulsaría en el mismo render y
       nadie podría entrar a ella. */
    aparatoListo: !puente.sabido || puente.listo,
  })
  /* 🚨 El salto de pestaña YA NO APLICA a la terminal externa: ahí el respaldo
     vive DENTRO del panel, en la misma página. Saltar de pestaña resolvía el
     mismo problema a medias —el salto es de IDA y no vuelve cuando el lector
     se recupera, así que la terminal se quedaba tecleando con el aparato ya
     sano y nadie enfrente para notarlo—.
     ⚠️ Para la HUELLA se conserva tal cual: ahí no hay respaldo en el panel, y
     el DigitalPersona también puede morirse. Ver COBRO-FACIAL.md → El respaldo tecleado vive en la MISMA página. */
  useEffect(() => {
    if (activeMethod === 'external_device') return
    if (respaldo.metodo && respaldo.metodo !== activeMethod) setActive(respaldo.metodo)
  }, [respaldo.metodo, activeMethod])

  /* 🚨 RECARGA EN REPOSO. La versión nueva se aplica sola, pero nunca a media
     captura: recargar con un número tecleado lo tira, y el cajero no entiende
     por qué. En una caja los momentos quietos ocurren cada pocos minutos, así
     que la actualización llega igual de rápido.
     "Quieto" = sin petición en vuelo, sin nada escrito, sin cola subiendo y
     sin el lector de huella ocupado. */
  const enReposo = !loading && !identifier && !lector.ocupado.current &&
    sinRed.cuenta.pendientes === 0
  useEffect(() => {
    const baja = alHaberVersion(() => { })
    if (enReposo) aplicarSiHay()
    return baja
  }, [enReposo])

  /* Cobro por número tecleado (o por lector de código de barras, que emula
     teclado y dispara el submit con Enter). La secuencia —mandar, y si la
     central no llegó a procesarlo decidirlo en local— vive en
     `utils/cicloDeCobro.js` y es LA MISMA que usa el ciclo biométrico. */
  /* 🚨 El MÉTODO entra por parámetro, no se deduce de la pestaña. El respaldo
     tecleado vive DENTRO del panel de la terminal externa, así que ahí
     `activeMethod` es `external_device` — y mandar un número de empleado con
     ese método lo buscaría en `external_employee_id`, donde el 5 del lector
     puede ser el número de otra persona. No fallaría: le cobraría a ella.
     Ver COBRO-FACIAL.md → Prohibido el respaldo por número de empleado. */
  const handleScan = async (e, metodo = activeMethod) => {
    e.preventDefault()
    if (!identifier.trim() || !metodo) return
    setLoading(true)
    setResult(null)
    try {
      await cobrarCon({ id: identifier.trim(), metodo })
    } finally {
      setLoading(false)
      setIdentifier('')
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }

  const meta = METHOD_META[activeMethod] || {}

  return (
    <div className="max-w-lg mx-auto mt-6">
      {/* Header */}
      <div className="mb-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold text-gray-800">Scanner</h1>
            {isSuperAdmin ? (
              <select
                value={scanClientId}
                onChange={e => {
                  const opt = e.target.options[e.target.selectedIndex]
                  setScanClientId(e.target.value)
                  setScanClientName(opt.text)
                }}
                className="mt-1.5 border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-600 bg-white shadow-sm max-w-xs">
                <option value="">— Seleccionar empresa —</option>
                {scanClients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            ) : (
              session?.client_name && (
                <p className="text-primary font-medium mt-0.5 text-sm">🏢 {session.client_name}</p>
              )
            )}
          </div>
          <BarraEstado
            redCaida={redCaida} estadoRed={estadoRed} sinRed={sinRed}
            imprimeTicket={imprimeTicket} qzDetail={qzDetail} badge={badge} />
        </div>
      </div>

      <AvisosTerminal
        sinRed={sinRed} estadoRed={estadoRed} redCaida={redCaida}
        plantillasViejas={lector.plantillasViejas}
        verPlantillas={activeMethod === 'biometric'}
        /* 🚨 El motivo del lector va FUERA de su pestaña. El respaldo saca al
           operador de ahí, así que dejarlo solo en el panel lo volvía
           invisible: la terminal salta al teclado sin explicar por qué. */
        /* ⚠️ Con la terminal externa el aviso NO sube aquí: el panel sigue en
           pantalla y dice el fallo junto al campo para teclear, que es donde
           hace falta. El banner existía porque el salto de pestaña se llevaba
           la explicación. Para la huella sigue igual. */
        lectorCaido={respaldo.degradado && activeMethod !== 'external_device'
          ? MENSAJE_LECTOR[puente.estado] : null}
        sinRespaldo={respaldo.sinRespaldo} />

      {/* Sin métodos habilitados */}
      {methods?.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-6 text-center text-amber-700">
          <div className="text-3xl mb-2">⚠️</div>
          <p className="font-medium">No hay métodos de cobro habilitados</p>
          <p className="text-sm mt-1">Un administrador debe habilitar al menos un método en Configuración.</p>
        </div>
      )}

      {/* Tabs de método, pestañas Núm. Empleado y Biométrico*/}
      {methods?.length > 0 && (
        <>
          <div className="flex gap-2 mb-4 p-1 bg-gray-100 rounded-xl">
            {pestanasVisibles(methods).map(m => {
              const info = METHOD_META[m.key] || {}
              return (
                <button
                  key={m.key}
                  onClick={() => setActive(m.key)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-lg text-sm font-medium transition-all
                    ${activeMethod === m.key
                      ? 'bg-white text-primary-500 shadow-sm'
                      : 'text-gray-500 hover:text-gray-700'}`}
                >
                  <span>{info.icon}</span>
                  <span className="hidden sm:inline">{info.label}</span>
                </button>
              )
            })}
          </div>

          {/* Los tres paneles de método. Cada uno vive en pages/scanner/ —
              lo que cambia entre ellos es de dónde sale la identidad; el cobro
              que sigue es el mismo (`cobrarCon`). */}
          {activeMethod === 'external_device' && (
            <PanelFacial lector={puente} sinRespaldo={respaldo.sinRespaldo}
              identifier={identifier}
              onCobrarNumero={e => handleScan(e, 'employee_number')}
              setIdentifier={setIdentifier} loading={loading} inputRef={inputRef} />
          )}

          {activeMethod !== 'biometric' && activeMethod !== 'external_device' && (
            <PanelNumero meta={meta} onSubmit={handleScan} identifier={identifier}
              setIdentifier={setIdentifier} loading={loading} inputRef={inputRef}
              activeMethod={activeMethod} />
          )}

          {activeMethod === 'biometric' && <PanelHuella lector={lector} />}
          {/* 🚨 Un cobro sin red que la central RECHAZÓ al subir ya no se pinta en
              verde: contradecía al aviso rojo de arriba (24-sep-2026). Se decide
              al pintar, sin tocar `result`: cambiarlo reimprimiría el ticket. */}
          {result && envioResultado !== 'rechazado' && (
            <ResultadoCobro
              result={result} envio={envioResultado} imprimeTicket={imprimeTicket}
              onReimprimir={impresion.reimprimir}
              showTicket={showTicket} setShowTicket={setShowTicket}
              muestraPrecio={muestraPrecio({ rol: session?.role, ocultaPrecio })} />
          )}

          {envioResultado !== 'rechazado' && (
            <TicketTermico
              result={result} clientId={scanClientId} showTicket={showTicket}
              clientName={session?.client_name}
              muestraPrecio={muestraPrecioEnTicket(ocultaPrecio)} />
          )}
        </>
      )}
    </div>
  )
}
