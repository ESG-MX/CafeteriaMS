import { useState } from 'react'
import SearchSelect from './SearchSelect'
import { rotuloPiso } from '../utils/formato'
import {
  MAX_PISO, MAX_COMENTARIO, MAX_CANTIDAD, MAX_LINEAS,
  limpiarPiso, puedeAgregar, agregarLineas, quitarLinea, cambiarComentario,
} from '../utils/capturaPiso'

/* Campos de la captura POR PISO (formato simple): el piso, la dieta con su
   cantidad, y la lista de lo agregado con un comentario por charola.
   Es CONTROLADO: el estado vive en la pantalla (`value` = { floor, lines }) para
   que ella decida cuándo registrar y cuándo vaciar. Toda la lógica está en
   `utils/capturaPiso.js` (probada); aquí solo se pinta.
   Se dibuja DENTRO del <form> de Comandas, en su rejilla de 2 columnas, por eso
   cada bloque lleva `sm:col-span-2`. Ver CLAUDE.md → Captura por piso. */

const inputCls = 'w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary'
const labelCls = 'block text-xs font-semibold text-gray-500 uppercase mb-1.5'

// Enter dentro de un campo NO registra la comanda (envío implícito del form):
// hace lo que el campo promete, o nada.
const alEnter = (fn) => (e) => { if (e.key === 'Enter') { e.preventDefault(); fn?.() } }

export default function CamposPiso({ value, onChange, diets, pisoRef, disabled = false }) {
  const [dietaId, setDietaId] = useState('')
  const [cantidad, setCantidad] = useState('1')
  const [error, setError] = useState('')

  // Piso válido Y dieta elegida: solo entonces hay algo que agregar.
  const listo = puedeAgregar(value.floor, dietaId)

  const agregar = () => {
    if (!listo) return
    const dieta = diets.find(d => String(d.id) === String(dietaId))
    const r = agregarLineas(value.lines, dieta, cantidad)
    if (r.error) return setError(r.error)
    setError('')
    onChange({ ...value, lines: r.lines })
    setDietaId('')          // la dieta vuelve a vacío: repetirla es subir la cantidad
    setCantidad('1')
  }

  const n = value.lines.length
  const piso = value.floor.trim() ? rotuloPiso(value.floor) : 'Sin piso'

  return (
    <>
      <div className="sm:col-span-2">
        <label className={labelCls}>Piso *</label>
        <input ref={pisoRef} value={value.floor} autoFocus maxLength={MAX_PISO} inputMode="text"
          disabled={disabled}
          onChange={e => onChange({ ...value, floor: limpiarPiso(e.target.value) })}
          onKeyDown={alEnter()}
          placeholder="Ej. 5, PB, Cuarto Piso - Traumatología" className={inputCls}/>
        <p className="text-[11px] text-gray-400 mt-0.5">
          Letras, números, espacios, guion, punto, coma y diagonal (máx. {MAX_PISO}).
        </p>
      </div>

      <div className="sm:col-span-2 grid gap-3 grid-cols-[minmax(0,1fr)_6rem] sm:grid-cols-[minmax(0,1fr)_6rem_auto] items-end">
        <div className="col-span-2 sm:col-span-1">
          <label className={labelCls}>Dieta</label>
          <SearchSelect options={diets} value={dietaId}
            onChange={d => { setDietaId(d ? String(d.id) : ''); setError('') }}
            placeholder="— Selecciona dieta —"/>
        </div>
        <div>
          <label className={labelCls}>Cantidad *</label>
          <input type="number" min={1} max={MAX_CANTIDAD} inputMode="numeric" value={cantidad}
            disabled={disabled}
            onChange={e => { setCantidad(e.target.value); setError('') }} onKeyDown={alEnter(agregar)}
            className={inputCls}/>
        </div>
        <button type="button" onClick={agregar} disabled={disabled || !listo}
          title={listo ? '' : 'Captura el piso y elige una dieta'}
          className="bg-primary hover:bg-primary-500 text-white font-semibold px-6 py-2.5 rounded-lg text-sm
                     transition-colors disabled:opacity-40">
          Agregar
        </button>
        {error && <p className="col-span-full text-xs text-red-600 -mt-1">❌ {error}</p>}
      </div>

      <div className="sm:col-span-2 rounded-xl border border-gray-200 bg-gray-50/60 p-3 flex flex-col min-h-0">
        <div className="flex items-baseline justify-between mb-2 px-1">
          <h3 className="text-sm font-semibold text-gray-500 uppercase">Dietas del piso</h3>
          <span className="text-xs text-gray-400">{n} de {MAX_LINEAS}</span>
        </div>

        {n === 0 ? (
          <p className="flex-1 flex items-center justify-center text-center text-sm text-gray-400 py-6">
            Agrega las dietas del piso. Cada una será una charola con su propio comentario.
          </p>
        ) : (
          /* Bloque con `space-y`, no `flex`: dentro de un contenedor con altura limitada las
             filas se encogen en vez de hacer scroll. En pantallas grandes la lista llena el
             alto que le deja el formulario. */
          <div className="flex-1 min-h-0 max-h-96 lg:max-h-none overflow-auto space-y-2 pr-1">
            {value.lines.map(l => (
              <div key={l.id}
                className="bg-white border border-gray-100 rounded-lg px-3 py-2 grid gap-x-3 gap-y-1
                           grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] items-center">
                <div className="min-w-0">
                  <div className="text-sm text-gray-400 truncate">{piso}</div>
                  <div className="text-base font-bold text-navy-900 leading-tight">{l.diet_name}</div>
                </div>
                <div className="min-w-0">
                  <input value={l.comments} maxLength={MAX_COMENTARIO} disabled={disabled}
                    onChange={e => onChange({ ...value, lines: cambiarComentario(value.lines, l.id, e.target.value) })}
                    onKeyDown={alEnter()}
                    placeholder="Comentario (opcional)"
                    className="w-full border rounded-lg px-2.5 py-2 text-base focus:outline-none focus:ring-2 focus:ring-primary"/>
                  {l.comments.length >= MAX_COMENTARIO - 50 && (
                    <div className="text-xs text-gray-400 text-right">{l.comments.length}/{MAX_COMENTARIO}</div>
                  )}
                </div>
                <button type="button" disabled={disabled}
                  onClick={() => onChange({ ...value, lines: quitarLinea(value.lines, l.id) })}
                  className="text-sm font-medium text-red-500 hover:text-red-700 px-1 disabled:opacity-40">
                  Quitar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  )
}
