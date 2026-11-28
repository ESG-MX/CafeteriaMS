import { useState, useEffect, useCallback } from 'react'
import api from '../api'

const MEALS = {
  desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena',
  colacion_matutina: 'Colación matutina', colacion_vespertina: 'Colación vespertina',
}
const fmt = (d) => new Date(String(d).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })

// Indicador compacto: la cifra y su rótulo en una sola línea.
const Dato = ({ label, valor, tono = 'text-navy-900' }) => (
  <div className="bg-gray-50 rounded-lg px-3 py-1.5 flex items-baseline gap-1.5">
    <span className={`text-lg font-bold ${tono}`}>{valor}</span>
    <span className="text-[11px] text-gray-500 uppercase tracking-wide">{label}</span>
  </div>
)

/* Recepciones por rango. Vive como pestaña del Historial y no como pantalla
   aparte: es otra tabla pero la misma pregunta —"¿qué pasó en estos días?"—.
   El resumen es lo que la vuelve útil: día por día nadie iba a sumar las
   diferencias a mano, y esa suma es la causa raíz que promete el Frente 3. */
/* `selector` (opcional): el selector de unidad que pone la pantalla; se dibuja como primer elemento de la
   tarjeta de filtros. Sin unidad elegida este componente SE SIGUE montando, para que el selector exista. */
export default function HistorialRecepciones({ clientId, selector = null }) {
  const [rango, setRango] = useState({ from: '', to: '' })
  const [data, setData]   = useState(null)   // null = todavía no se sabe
  const [error, setError] = useState('')

  const cargar = useCallback(async (extra = {}) => {
    if (!clientId) { setData(null); return }
    setError('')
    try {
      const { data } = await api.get('/entregas/historial',
        { params: { client_id: clientId, ...rango, ...extra } })
      setData(data)
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo cargar')
      setData(null)
    }
  }, [clientId, rango])

  useEffect(() => { cargar() }, [clientId])

  const r = data?.resumen

  return (
    <div className="flex flex-col flex-1 min-h-0">
      {/* Tarjeta de filtros (fija). Fila 1: unidad, desde, hasta y Buscar. Fila 2: indicadores y la nota. */}
      <div className="shrink-0 bg-white rounded-xl shadow px-4 py-3 mb-3 flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 items-end">
        {selector && <div className="flex-1 min-w-[260px] max-w-md">{selector}</div>}
        <div>
          <label className="text-xs text-gray-600 block mb-0.5">Desde</label>
          <input type="date" value={rango.from} onChange={e => setRango(v => ({ ...v, from: e.target.value }))}
            className="border rounded-lg px-2 py-1.5 text-sm"/>
        </div>
        <div>
          <label className="text-xs text-gray-600 block mb-0.5">Hasta</label>
          <input type="date" value={rango.to} onChange={e => setRango(v => ({ ...v, to: e.target.value }))}
            className="border rounded-lg px-2 py-1.5 text-sm"/>
        </div>
        <button onClick={() => cargar()} className="bg-primary text-white rounded-lg px-4 py-1.5 text-sm">
          Buscar
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {r && (
          <>
            <Dato label="Entregas" valor={r.entregas}/>
            <Dato label="Con diferencia" valor={r.con_diferencia}
              tono={r.con_diferencia ? 'text-amber-700' : 'text-green-700'}/>
            <Dato label="Charolas" valor={r.diferencia > 0 ? `+${r.diferencia}` : r.diferencia}
              tono={r.diferencia ? 'text-amber-700' : 'text-green-700'}/>
          </>
        )}
        <span className="text-[11px] text-gray-400">Sin fechas: el mes en curso.</span>
      </div>
      </div>

      {error && <p className="text-danger text-sm mb-3 shrink-0">{error}</p>}

      {/* La tabla ocupa el resto del alto y es lo único que se desplaza, con el encabezado pegado arriba */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-white rounded-xl shadow">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>{['Fecha', 'Área', 'Turno', 'Censo', 'Enviadas', 'Recibidas', 'Recibió', 'Motivo / obs.']
              .map(h => <th key={h} className="sticky top-0 z-10 bg-gray-50 text-left px-3 py-2 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
          </thead>
          <tbody>
            {!data?.rows?.length ? (
              <tr><td colSpan={8} className="text-center py-10 text-gray-400 text-sm">
                {clientId ? 'Sin entregas en el rango.' : 'Selecciona una unidad hospital.'}
              </td></tr>
            ) : data.rows.map(e => (
              <tr key={e.id} className="border-b hover:bg-gray-50">
                <td className="px-3 py-2 text-xs">{fmt(e.service_date)}</td>
                <td className="px-3 py-2">{e.department}</td>
                <td className="px-3 py-2 text-xs text-gray-500">{MEALS[e.meal] || e.meal}</td>
                <td className="px-3 py-2 text-xs text-gray-500">{e.patients ?? '—'}</td>
                <td className="px-3 py-2">{e.sent}</td>
                <td className={`px-3 py-2 font-semibold ${e.received === e.sent ? 'text-green-700' : 'text-amber-700'}`}>
                  {e.received}
                </td>
                <td className="px-3 py-2 text-xs">{e.received_by}</td>
                <td className="px-3 py-2 text-xs">
                  {e.reason && <div className="text-amber-700">{e.reason}</div>}
                  {e.notes && <div className="text-gray-500">{e.notes}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
