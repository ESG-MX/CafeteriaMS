import { useLocation } from 'react-router-dom'
import useEstadoServicio from '../hooks/useEstadoServicio'
import { ESTADO, MENSAJES, muestraAvisoServicio } from '../utils/estadoServicio'

/* Aviso de que el sistema no contesta: se está desplegando una versión nueva
   (el App Service tarda uno o dos minutos en reiniciar) o no hay conexión.

   Es un BANNER, no un modal: no bloquea la pantalla ni quita lo que el usuario
   tenga a medio capturar. Se quita solo cuando el sistema vuelve (ver
   `useEstadoServicio`). Scanner y POS no lo llevan: tienen su propio indicador
   de conexión y un segundo aviso solo estorbaría. */
export default function AvisoServicio() {
  const estado = useEstadoServicio()
  const { pathname } = useLocation()

  if (estado === ESTADO.ok || !muestraAvisoServicio(pathname)) return null

  const actualizando = estado === ESTADO.actualizando
  return (
    <div role="status" aria-live="polite"
      className={`shrink-0 px-6 py-2 text-sm flex items-center gap-3 border-b
        ${actualizando
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-red-50 border-red-200 text-red-800'}`}>
      <span aria-hidden="true">{actualizando ? '🔄' : '⚠️'}</span>
      <span>{MENSAJES[estado]}</span>
    </div>
  )
}
