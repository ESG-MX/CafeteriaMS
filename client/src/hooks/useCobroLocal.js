import { useCallback, useEffect, useRef, useState } from 'react'
import api from '../api'
import { guardar, leer, resolverCobro, llavesDeCobro, momentoLocal, antiguedadDias, estaFresca } from '../utils/copiaLocal'
import { almacenDeCobros, encolar, buscarEnCola, sincronizar, conteo, rechazadas, descartar, pendientes } from '../utils/colaCobros'
import { recordar, buscar as buscarConfirmada, listarDeUnidad } from '../utils/clavesRecientes'
import { repetidoSinRed, envioDelCobro, sembrarEnfriamiento, sembrarEsperaHuella } from '../utils/cicloDeCobro'
import { pedirPersistencia } from '../utils/almacenLocal'
import { VERSION } from '../utils/actualizacion'

/* ─────────────────────────────────────────────────────────────────────────
   COBRO SIN RED — el cableado entre la copia local y la cola.

   Aquí no hay reglas: la decisión vive en `utils/copiaLocal.js` y la política
   de la cola en `utils/colaCobros.js`, las dos puras y probadas. Este hook
   solo las junta con la red y con React, que es lo que el entorno `node` de
   las pruebas no puede montar. Si algo empieza a decidir aquí, va abajo.
───────────────────────────────────────────────────────────────────────── */

// Cada media hora basta: empleados y horarios no cambian en el turno.
const REFRESCO_MS = 30 * 60 * 1000

/* ⚠️ `hayEnlace`, NO `enLinea`: el trabajo de fondo sí puede aprovechar una red
   lenta. Con `enLinea` (enlace perfecto) una unidad en `degradado` acumulaba
   cobros sin intentar subirlos ni una vez — y un enlace lento puede durar
   días, que es justo cuando más importa drenar la cola. */
export default function useCobroLocal({ clientId, hayEnlace, antesDeSubir }) {
  /* En un ref: `antesDeSubir` cambia de identidad en cada render, y como
     dependencia del efecto de abajo dispararía la subida sin parar. */
  const antesRef = useRef(antesDeSubir)
  antesRef.current = antesDeSubir

  const almacen = useRef(null)
  if (!almacen.current) almacen.current = almacenDeCobros()

  const [copia, setCopia]   = useState(null)
  const [cuenta, setCuenta] = useState({ pendientes: 0, rechazadas: 0 })
  const [casos, setCasos]   = useState([])       // las rechazadas, para mostrarlas
  /* En qué quedó cada cobro que subió esta pestaña: { [clave]: 'subido' | 'rechazado' }.
     Lo lee la tarjeta del último cobro (envioDelCobro). Se guarda aquí y no se
     deriva de `casos` porque "Ya lo vi" saca el rechazado de la cola, y la
     tarjeta volvería a decir "se enviará". */
  const [resueltas, setResueltas] = useState({})
  useEffect(() => setResueltas({}), [clientId])

  const refrescarCuenta = useCallback(async () => {
    setCuenta(await conteo(almacen.current))
    setCasos(await rechazadas(almacen.current))
  }, [])

  // Lo guardado sirve desde el primer instante, sin esperar a la red
  useEffect(() => { setCopia(leer(clientId)); refrescarCuenta() }, [clientId, refrescarCuenta])

  /* Se pide UNA vez, al abrir la pantalla de cobro: es la que guarda la cola.
     null = el navegador no lo soporta y no se sabe. */
  const [persistente, setPersistente] = useState(null)
  useEffect(() => {
    pedirPersistencia().then(ok => {
      setPersistente(ok)
      if (ok === false) console.warn('⚠️  El navegador NO garantiza el almacenamiento: la cola de cobros podría borrarse si se llena el disco')
    })
  }, [])

  const bajarCopia = useCallback(async () => {
    if (!clientId) return
    try {
      /* La versión viaja aquí y no en un endpoint propio: la copia ya se pide
         cada 30 min, así que el reporte sale gratis. Sin esto, un kiosco
         clavado en un bundle viejo solo se detecta yendo a la máquina. */
      const { data } = await api.get('/cobro/copia', {
        params: { client_id: clientId },
        headers: { 'X-CMS-Version': VERSION },
      })
      /* Se usa aunque no se haya podido persistir: sin cuota dura lo que la
         pestaña, que es peor que guardarla y mucho mejor que no cobrar. */
      guardar(data)
      setCopia(data)
    } catch {
      /* Se CONSERVA la copia anterior. Una vieja sirve más que ninguna, y el
         aviso de antigüedad ya le dice al operador en qué estado está. */
    }
  }, [clientId])

  const sincronizarAhora = useCallback(async () => {
    if (!clientId) return null
    const r = await sincronizar(almacen.current,
      async (cobro) => (await api.post('/cobro/sync', cobro)).data,
      Date.now(),
      /* Lo que la central ya tiene se recuerda: si el lector lo vuelve a
         entregar en un F5 sin red, no se encola otra vez. */
      { alSubir: (item, resp) => {
          const clave = item.cobro?.client_request_id
          recordar(clientId, clave, resp, undefined, undefined, {
            identificador: item.cobro?.identifier, metodo: item.cobro?.method,
            ocurrido_en: item.local?.ocurrido_en,
          })
          if (clave) setResueltas(prev => ({ ...prev, [clave]: 'subido' }))
        } })
    /* Los rechazados se quedan en la cola, marcados: de ahí se leen. */
    const rechazados = {}
    for (const i of await rechazadas(almacen.current))
      if (i.cobro?.client_request_id) rechazados[i.cobro.client_request_id] = 'rechazado'
    setResueltas(prev => ({ ...prev, ...rechazados }))
    await refrescarCuenta()
    return r
  }, [clientId, refrescarCuenta])

  /* Al recuperar el enlace: primero SUBIR lo pendiente, luego refrescar la
     copia. En ese orden a propósito — lo encolado es lo único que solo existe
     aquí; la copia se puede volver a pedir siempre.
     🚨 Corre también con el enlace LENTO: nada de esto está en la ruta del
     cobro, y `api` ya trae su propio tope (TIMEOUT_GENERAL) para que una
     petición colgada no quede esperando para siempre. Si aun así no pasa,
     `sincronizar` se detiene sola al primer 'esperar' y lo reintenta al
     siguiente ciclo. */
  useEffect(() => {
    if (!clientId || !hayEnlace) return
    let vivo = true
    const ciclo = async () => {
      /* 🚨 RENOVAR LA SESIÓN ANTES DE SUBIR. Tras un corte de más de 30 min el
         token del kiosco está vencido y `/cobro/sync` lo rechaza con 401 —solo
         `/auth/renew` tiene la gracia—; el interceptor de api.js respondía
         cerrando la sesión y mandando al Login. Esperando la renovación primero,
         la cola sube con un token vivo. Si la renovación falla no se impide
         intentar: la cola ya sabe esperar ante un 401. */
      try { await antesRef.current?.() } catch { /* subir igual */ }
      await sincronizarAhora()
      if (vivo) await bajarCopia()
    }
    ciclo()
    const t = setInterval(ciclo, REFRESCO_MS)
    return () => { vivo = false; clearInterval(t) }
  }, [clientId, hayEnlace, bajarCopia, sincronizarAhora])

  /* Cobra contra la copia y lo encola. Devuelve la misma forma que la central.
     `null` = esta terminal no tiene con qué decidir, y quien llama debe mostrar
     el fallo de red tal cual: fingir un cobro sin base sería peor. */
  const cobrarSinRed = useCallback(async ({ identifier, method, clave, empleadoId, ocurridoEn }) => {
    /* 🚨 ANTES que la copia: si esta clave ya se cobró —la central la confirmó
       o ya está en la cola— se contesta el cobro original como `duplicada`, y
       el Scanner calla el replay del lector. Va antes del `if (!copia)` porque
       para responder esto no hace falta la copia. Ver cicloDeCobro.js →
       repetidoSinRed. */
    const repetido = repetidoSinRed({
      clave,
      confirmado: buscarConfirmada(clientId, clave),
      enCola: await buscarEnCola(almacen.current, clave),
    })
    if (repetido) return repetido

    if (!copia) return null
    /* Con qué se busca lo decide `llavesDeCobro`, no este hook: el facial se
       traduce por su columna y nunca cae al número de empleado. */
    const r = resolverCobro(copia,
      { ...llavesDeCobro(method, identifier), empleadoId, ...momentoLocal(copia) })
    if (r.status !== 'approved') return r

    const capturado = new Date().toISOString()
    const { duplicada, item } = await encolar(almacen.current, {
      /* Sin bandera de "offline": lo declara la RUTA a la que va (/cobro/sync).
         Una bandera en el cuerpo se puede encender por accidente; una ruta no. */
      cobro: {
        identifier, method, client_id: clientId,
        client_request_id: clave,
        captured_at: capturado,
      },
      local: {
        employee_name: r.employee_name, employee_number: r.employee_number,
        service_name: r.service_name, price: r.price,
        /* 🚨 Va en `local`, NO en `cobro`: `cobro` es lo que se sube a la
           central y no debe cambiar. Solo reconstruye la espera tras un F5. */
        ...(ocurridoEn ? { ocurrido_en: ocurridoEn } : {}),
      },
    })
    /* La cola no acepta la clave dos veces. Ya se revisó arriba, pero dos
       cobros pueden cruzarse entre la revisión y el `agregar`. */
    if (duplicada) return repetidoSinRed({ clave, enCola: item })
    await refrescarCuenta()
    return { ...r, clave, timestamp: capturado }
  }, [copia, clientId, refrescarCuenta])

  /* La central aprobó en línea: se recuerda la clave. Ver clavesRecientes.js. */
  const recordarConfirmado = useCallback((clave, resultado, origen) =>
    recordar(clientId, clave, resultado, undefined, undefined, {
      identificador: origen?.id, metodo: origen?.metodo, ocurrido_en: origen?.ocurridoEn,
    }), [clientId])

  /* La espera por persona con lo guardado: ver cicloDeCobro.js →
     sembrarEnfriamiento. Falla suave: sin almacén, espera vacía (como hoy). */
  const semillaEnfriamiento = useCallback(async () => {
    try {
      return sembrarEnfriamiento({
        cola: await pendientes(almacen.current),
        confirmados: listarDeUnidad(clientId),
        clientId,
      })
    } catch { return {} }
  }, [clientId])

  /* La misma idea para la HUELLA, en función aparte: la del aparato no se toca.
     Ver cicloDeCobro.js → sembrarEsperaHuella. Falla suave, igual que arriba. */
  const semillaHuella = useCallback(async () => {
    try {
      return sembrarEsperaHuella({
        cola: await pendientes(almacen.current),
        confirmados: listarDeUnidad(clientId),
        clientId,
      })
    } catch { return {} }
  }, [clientId])

  const descartarCaso = useCallback(async (id) => {
    await descartar(almacen.current, id)
    await refrescarCuenta()
  }, [refrescarCuenta])

  return {
    copia,
    persistente,
    listaParaOperar: Boolean(copia),
    diasDeAntiguedad: copia ? Math.floor(antiguedadDias(copia)) : null,
    copiaFresca: copia ? estaFresca(copia) : false,
    cuenta, casos,
    cobrarSinRed, recordarConfirmado, sincronizarAhora, descartarCaso, semillaEnfriamiento, semillaHuella,
    envioDe: (result) => envioDelCobro(result, resueltas),
  }
}
