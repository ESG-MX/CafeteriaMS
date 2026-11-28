import { useEffect, useState } from 'react'
import axios from 'axios'
import { URL_SALUD } from './useConexion'
import {
  ESTADO, INTERVALO_SONDA_MS, estadoActual, alCambiarEstado, registrarExito,
} from '../utils/estadoServicio'

/* ─────────────────────────────────────────────────────────────────────────
   Pega el estado de `utils/estadoServicio.js` a React y, MIENTRAS hay aviso,
   pregunta cada pocos segundos si el sistema ya volvió.

   ⚠️ La sonda usa `axios` PELADO, no el `api` de la app, por la misma razón que
   `useConexion`: el interceptor de `api` cierra sesión ante un 401 y, además,
   avisaría de su propio fallo — la sonda no debe poder desloguear a nadie ni
   mantener encendido el aviso que ella misma debe apagar.

   Aquí no hay reglas: qué cuenta como "caído" vive en `utils/estadoServicio.js`,
   que sí tiene pruebas (el entorno `node` no monta React).
───────────────────────────────────────────────────────────────────────── */
export default function useEstadoServicio() {
  const [estado, setEstado] = useState(estadoActual())

  useEffect(() => alCambiarEstado(setEstado), [])

  useEffect(() => {
    if (estado === ESTADO.ok) return
    let vivo = true
    let timer
    const sondear = async () => {
      try {
        await axios.get(URL_SALUD, { timeout: 5000 })
        if (vivo) registrarExito()
      } catch { /* sigue caído: se vuelve a intentar */ }
      if (vivo) timer = setTimeout(sondear, INTERVALO_SONDA_MS)
    }
    timer = setTimeout(sondear, INTERVALO_SONDA_MS)
    return () => { vivo = false; clearTimeout(timer) }
  }, [estado])

  return estado
}
