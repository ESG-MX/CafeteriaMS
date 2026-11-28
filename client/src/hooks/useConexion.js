import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { estadoDe, ESTADOS, TIMEOUT_COBRO, hayEnlace } from '../utils/conexion'

/* Sondeo del estado real de la conexión con la CENTRAL.

   🚨 No usa `navigator.onLine`: eso solo sabe si hay cable o wifi, no si se
   alcanza Azure. Una unidad con el CPE levantado y sin ruta a la central
   aparecería "en línea" estando muerta — que es exactamente el caso del 27.

   ⚠️ Usa `axios` PELADO, no el `api` de la app: el interceptor de `api` cierra
   sesión ante un 401, y la sonda no debe poder desloguear a nadie. Además así
   no lleva el token, coherente con que el endpoint no pida sesión.

   La lógica pura (umbrales, clasificación) vive en utils/conexion.js. */
const INTERVALO_MS = Number(import.meta.env?.VITE_SONDEO_MS) || 20000

/* Misma base que `api.js`, resuelta a mano porque la sonda NO usa ese cliente.
   ⚠️ Con una ruta relativa, en `npm run dev` el sondeo pegaba al servidor de
   Vite (5173) en vez de al de Express (3001) y SIEMPRE daba "sin conexión":
   en local todo parecía un corte permanente. En producción no se notaba —mismo
   origen— así que el defecto solo aparecía al probar. */
export const URL_SALUD = (import.meta.env?.VITE_API_URL || '/api').replace(/\/+$/, '') + '/health'

export default function useConexion({ habilitado = true } = {}) {
  const [estado, setEstado] = useState(ESTADOS.linea)
  const [ultimo, setUltimo] = useState(null)   // ms de la última medición
  const vivo = useRef(true)

  useEffect(() => {
    if (!habilitado) return
    vivo.current = true
    let timer

    const sondear = async () => {
      const t0 = Date.now()
      let ok = false
      try {
        /* El timeout es el MISMO del cobro: si la central no contesta en lo que
           el cobro está dispuesto a esperar, el indicador ya debe avisarlo. Con
           umbrales distintos, el badge diría "en línea" mientras los cobros se
           caen. */
        await axios.get(URL_SALUD, { timeout: TIMEOUT_COBRO })
        ok = true
      } catch { ok = false }

      if (!vivo.current) return
      const ms = Date.now() - t0
      setUltimo(ms)
      setEstado(estadoDe({ ok, ms }))
      timer = setTimeout(sondear, INTERVALO_MS)
    }

    sondear()
    return () => { vivo.current = false; clearTimeout(timer) }
  }, [habilitado])

  /* `enLinea` es para lo que el CAJERO ve; `hayEnlace` para el trabajo de
     fondo, que sí puede aprovechar una red lenta. Ver utils/conexion.js. */
  return {
    estado, ultimo,
    enLinea: estado === ESTADOS.linea,
    hayEnlace: hayEnlace(estado),
  }
}
