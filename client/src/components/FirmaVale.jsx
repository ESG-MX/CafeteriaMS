import { useState, useRef } from 'react'
import FirmaCanvas from './FirmaCanvas'
import useCerrarConEsc from '../hooks/useCerrarConEsc'

/* Paso de FIRMA de un vale: se abre al pulsar «Registrar vale», con lo que se va a
   registrar a la vista. Una sola firma: la de quien autoriza (su nombre es el
   «autorizado por» del vale). Hasta que no hay trazo no se puede confirmar.

   🚨 El doble clic: la guardia es SÍNCRONA (un `ref`), porque el estado que apaga el
   botón llega un render tarde y dos clics rápidos mandarían dos vales (con dos folios).
   El servidor tampoco tiene idempotencia aquí, así que esta guardia es la defensa.

   El padre hace la llamada y decide qué pasa si falla: este componente solo recoge la
   firma, pinta el error que le pasan y evita el doble envío.
   Ver CLAUDE.md → Vales con folio y firma. */
export default function FirmaVale({ titulo, autoriza, resumen = [], onConfirmar, onCancelar, guardando, error }) {
  const [firma, setFirma] = useState('')
  const enviando = useRef(false)

  // Esc cancela, salvo mientras se está registrando (cerrar a medias dejaría la duda de si se guardó).
  useCerrarConEsc(onCancelar, !guardando)

  const confirmar = async () => {
    if (!firma || guardando || enviando.current) return
    enviando.current = true
    try { await onConfirmar(firma) } finally { enviando.current = false }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      role="dialog" aria-modal="true" aria-label="Firmar el vale">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-xl max-h-[92vh] overflow-auto p-5">
        <h2 className="text-lg font-bold text-gray-800">Firmar y registrar el vale</h2>
        {titulo && <p className="text-sm text-gray-500 mt-0.5">{titulo}</p>}

        <div className="mt-3 rounded-lg bg-gray-50 border border-gray-100 p-3 text-sm space-y-1">
          <div className="text-gray-600">Autoriza: <strong className="text-gray-800">{autoriza}</strong></div>
          {resumen.map((r, i) => <div key={i} className="text-gray-600">{r}</div>)}
        </div>

        <div className="mt-4">
          <FirmaCanvas etiqueta="Firma de quien autoriza *" onChange={setFirma} alto={170}/>
        </div>

        {error && <p className="text-sm text-red-600 mt-3">❌ {error}</p>}

        <div className="flex gap-2 justify-end mt-4">
          <button type="button" onClick={onCancelar} disabled={guardando}
            className="px-4 py-2 rounded-lg text-sm border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            Cancelar
          </button>
          <button type="button" onClick={confirmar} disabled={!firma || guardando}
            title={firma ? '' : 'Falta la firma de quien autoriza'}
            className="px-5 py-2 rounded-lg text-sm font-semibold bg-primary hover:bg-primary-500 text-white disabled:opacity-40">
            {guardando ? 'Registrando…' : 'Firmar y registrar vale'}
          </button>
        </div>
      </div>
    </div>
  )
}
