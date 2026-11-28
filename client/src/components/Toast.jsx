import { useEffect } from 'react'

/* Aviso breve que NO bloquea: aparece abajo a la derecha y se quita solo. No es
   un modal (no tapa la pantalla ni exige Esc), así que no entra en la regla de
   `modalesEsc.test.js`. Los errores duran más: hay que alcanzar a leerlos.
   `aviso` = { tipo: 'ok' | 'error', texto } o null. */
export default function Toast({ aviso, onClose }) {
  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(onClose, aviso.tipo === 'error' ? 9000 : 3500)
    return () => clearTimeout(t)
  }, [aviso, onClose])

  if (!aviso) return null
  const error = aviso.tipo === 'error'
  return (
    <div role={error ? 'alert' : 'status'} aria-live={error ? 'assertive' : 'polite'}
      className={`fixed bottom-4 right-4 z-40 max-w-sm flex items-start gap-3 rounded-lg px-4 py-3
        text-sm shadow-lg border ${error
          ? 'bg-red-50 border-red-200 text-red-800'
          : 'bg-green-50 border-green-200 text-green-800'}`}>
      <span className="flex-1">{aviso.texto}</span>
      <button type="button" onClick={onClose} aria-label="Cerrar aviso"
        className="opacity-60 hover:opacity-100 leading-none">✕</button>
    </div>
  )
}
