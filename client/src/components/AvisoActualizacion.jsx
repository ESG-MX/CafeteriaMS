import { useEffect, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { esKiosco } from '../context/permissions'
import { VERSION, alHaberVersion, hayVersionNueva, aplicarSiHay, recargarSeguro } from '../utils/actualizacion'
import { tomarMarca } from '../utils/avisoActualizacion'
import { hayProcesoEnCurso } from '../utils/procesosEnCurso'

/* Avisos de la actualización de la app:
     · «Hay una versión nueva» con botón Actualizar ahora (la versión también se
       aplica sola al cambiar de pantalla, como siempre);
     · «Sistema actualizado» tras recargar, para que el parpadeo no quede sin explicar.

   Es un BANNER, no un modal (`fixed inset-0`): no tapa la pantalla ni quita lo que
   se esté capturando. `components/modalesEsc.test.js` exige que todo modal cierre
   con Esc; esto no lo es.

   El botón queda DESACTIVADO mientras haya un proceso en curso (una carga de
   empleados, una descarga): recargar lo abortaría. Y solo sale si la página de
   verdad no trae el código nuevo (ver `utils/actualizacion.js`).

   Las cuentas de KIOSCO (scanner, cocina) no lo ven: nadie toca el navegador ahí y
   un botón que nadie pulsa solo ocuparía espacio. Ellas se actualizan solas en su
   momento de reposo (Scanner) o al cambiar de pantalla; la versión se lee en su barra. */
export default function AvisoActualizacion() {
  const { session } = useAuth()
  const [hay, setHay] = useState(hayVersionNueva())
  const [aplicando, setAplicando] = useState(false)
  const [hayProceso, setHayProceso] = useState(() => hayProcesoEnCurso())
  /* La marca se toma SIEMPRE (también en kioscos) para que no quede olvidada, y se
     lee al crear el estado —no en un efecto— porque es un dato que ya existe al
     cargar la página, no algo que llegue de fuera después. */
  const [actualizado, setActualizado] = useState(() => Boolean(tomarMarca(VERSION)))

  useEffect(() => alHaberVersion(() => setHay(true)), [])

  // Mientras el aviso está puesto, se vigila si hay algo en curso (cada segundo basta).
  useEffect(() => {
    if (!hay) return
    const t = setInterval(() => setHayProceso(hayProcesoEnCurso()), 1000)
    return () => clearInterval(t)
  }, [hay])

  // El aviso de "actualizado" se quita solo
  useEffect(() => {
    if (!actualizado) return
    const t = setTimeout(() => setActualizado(false), 8000)
    return () => clearTimeout(t)
  }, [actualizado])

  if (esKiosco(session?.role)) return null

  const actualizar = () => {
    if (aplicando || hayProcesoEnCurso()) return
    setAplicando(true)
    // Si había un worker esperando, el relevo dispara `controllerchange` y la app se
    // recarga sola. Si no lo había (o el relevo no llega), se recarga directo: la
    // navegación va primero a la red, así que trae lo nuevo de todos modos.
    if (!aplicarSiHay()) { recargarSeguro(); return }
    setTimeout(recargarSeguro, 5000)
  }

  if (hay) {
    return (
      <div role="status" aria-live="polite"
        className="shrink-0 px-6 py-2 text-sm flex items-center gap-3 flex-wrap border-b bg-blue-50 border-blue-200 text-blue-900">
        <span aria-hidden="true">✨</span>
        <span className="flex-1 min-w-[16rem]">
          Hay una versión nueva del sistema. Se aplica sola al cambiar de pantalla, o puedes
          actualizar ahora. Si estás capturando algo, termínalo antes.
          {hayProceso && (
            <strong className="block">Hay un proceso en curso: espera a que termine para actualizar.</strong>
          )}
        </span>
        <button type="button" onClick={actualizar} disabled={aplicando || hayProceso}
          className="bg-primary text-white px-3 py-1 rounded-lg text-xs font-medium disabled:opacity-60">
          {aplicando ? 'Actualizando…' : hayProceso ? 'Proceso en curso…' : 'Actualizar ahora'}
        </button>
      </div>
    )
  }

  if (actualizado) {
    return (
      <div role="status" aria-live="polite"
        className="shrink-0 px-6 py-2 text-sm flex items-center gap-3 border-b bg-green-50 border-green-200 text-green-800">
        <span aria-hidden="true">✅</span>
        <span className="flex-1">Sistema actualizado a la versión {VERSION}.</span>
        <button type="button" onClick={() => setActualizado(false)}
          className="text-xs text-green-700 hover:underline">Cerrar</button>
      </div>
    )
  }

  return null
}
