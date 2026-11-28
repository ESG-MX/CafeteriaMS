import { useEffect, useRef } from 'react'
import { registrar, alPresionar } from '../utils/escModales'

/* Que la tecla Esc cierre este modal. Se llama una vez dentro del componente del modal:

     useCerrarConEsc(onClose)                 // siempre
     useCerrarConEsc(onClose, !guardando)     // no mientras algo se está guardando

   `activo = false` lo deja fuera de la pila (el de abajo, si lo hay, vuelve a ser el que cierra).
   Los modales que no se pueden cerrar a medias (guardando, o mostrando algo que no se vuelve a mostrar)
   pasan `activo = false` en ese momento: un Esc suelto no debe tirar lo que la persona no ha terminado.
   La lógica vive en `utils/escModales.js` (pura y probada); el hook solo la conecta. */
export default function useCerrarConEsc(onClose, activo = true) {
  const cierre = useRef(onClose)
  cierre.current = onClose          // siempre el más reciente, sin volver a registrar el modal

  useEffect(() => {
    if (!activo) return undefined
    const quitar = registrar(() => cierre.current?.())
    window.addEventListener('keydown', alPresionar)
    return () => { window.removeEventListener('keydown', alPresionar); quitar() }
  }, [activo])
}
