import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { money } from '../utils/formato'
import { mensajeDeFallo, esFalloDeRed } from '../utils/conexion'

const fmtDate = s => new Date(String(s).slice(0, 10) + 'T00:00:00').toLocaleDateString('es-MX', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' })

export default function Corte() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'

  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : String(session?.client_id || ''))
  const [shift,    setShift]    = useState(null)       // { closed, totals, record, close_time, ... }
  const [closes,   setCloses]   = useState([])
  const [cash,     setCash]     = useState('')
  const [closeTime, setCloseTime] = useState('22:00')
  const [savingTime, setSavingTime] = useState(false)
  const [closing,  setClosing]  = useState(false)
  const [loading,  setLoading]  = useState(false)
  const [msg,      setMsg]      = useState(null)

  const load = async () => {
    if (!clientId) { setShift(null); setCloses([]); return }
    setLoading(true)
    try {
      const [s, h, c] = await Promise.all([
        api.get('/orders/shift', { params: { client_id: clientId } }),
        api.get('/orders/closes', { params: { client_id: clientId } }),
        api.get(`/clients/${clientId}`),
      ])
      setShift(s.data)
      setCloses(h.data)
      setCloseTime(c.data.close_time || '22:00')
      setMsg(null)
    } catch (e) {
      setMsg({ ok: false, text: mensajeDeFallo(e) })
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [clientId])

  const cerrar = async () => {
    if (!window.confirm('¿Cerrar el turno de hoy? Después no se podrán registrar más ventas de este día.')) return
    setClosing(true); setMsg(null)
    try {
      await api.post('/orders/close', { client_id: clientId, cash_counted: Number(cash) || 0 })
      setCash('')
      setMsg({ ok: true, text: 'Turno cerrado correctamente.' })
      load()
    } catch (e) {
      /* 🚨 Con un timeout el cierre PUDO haber ocurrido: "Error al cerrar el
         turno" haría creer que no, y el turno quedaría abierto en la cabeza del
         cajero pero cerrado en la base.
         Reintentar es seguro —el servidor responde 409 "ya tiene corte
         cerrado"— pero lo correcto es recargar y mirar. */
      setMsg({ ok: false, text: esFalloDeRed(e)
        ? mensajeDeFallo(e) + ' Recarga la pantalla para ver si el corte quedó registrado.'
        : (e.response?.data?.error || 'Error al cerrar el turno') })
    } finally { setClosing(false) }
  }

  const saveCloseTime = async () => {
    setSavingTime(true); setMsg(null)
    try {
      await api.put(`/clients/${clientId}/settings`, { close_time: closeTime })
      setMsg({ ok: true, text: 'Hora de cierre actualizada.' })
      load()
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Error al guardar la hora' })
    } finally { setSavingTime(false) }
  }

  const noClient = isSuperAdmin && !clientId
  const t = shift?.totals
  const diff = t ? (Number(cash) || 0) - t.efectivo : 0

  return (
    <div>
      <div className="flex items-start justify-between mb-1 flex-wrap gap-3">
        <h1 className="text-2xl font-bold text-gray-800">Corte de turno</h1>
        {isSuperAdmin && (
          <div className="w-64">
            <ClientSearchSelect clients={clients} value={clientId}
              onChange={c => setClientId(c ? String(c.id) : '')} placeholder="— Seleccionar tiendita —"/>
          </div>
        )}
      </div>
      <p className="text-sm text-gray-500 mb-5">Cierre de caja del día. Tras la hora de cierre o al cerrar manualmente, no se registran más ventas.</p>

      {msg && (
        <div className={`mb-4 rounded-lg px-4 py-2.5 text-sm border ${msg.ok ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {msg.ok ? '✅ ' : '❌ '}{msg.text}
        </div>
      )}

      {noClient ? (
        <div className="text-center py-16 text-gray-400">Selecciona una unidad retail</div>
      ) : loading || !shift ? (
        <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Turno de hoy */}
          <div className="lg:col-span-2">
            <div className={`rounded-xl border p-5 mb-4 ${shift.closed ? 'bg-gray-50 border-gray-200' : 'bg-white border-gray-100 shadow'}`}>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-semibold text-gray-800 capitalize">{fmtDate(shift.date)}</h2>
                  <p className="text-xs text-gray-400">Hora local {shift.now_local} · cierre {shift.close_time}</p>
                </div>
                <span className={`px-3 py-1 rounded-full text-xs font-semibold ${shift.closed ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-700'}`}>
                  {shift.closed ? (shift.record ? '🔒 Cerrado' : '🔒 Cerrado por horario') : '🟢 Turno abierto'}
                </span>
              </div>

              {/* Totales (Z) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                <Stat label="Ventas" value={t.pedidos}/>
                <Stat label="Efectivo" value={money(t.efectivo)} accent="text-green-700"/>
                <Stat label="Tarjeta" value={money(t.tarjeta)} accent="text-blue-700"/>
                <Stat label="Total" value={money(t.total)} accent="text-primary"/>
              </div>
              <div className="text-xs text-gray-400 mb-1">De ese total, IVA: <strong className="text-gray-600">{money(t.iva)}</strong></div>

              {/* Conteo de efectivo + cierre */}
              {shift.record ? (
                <div className="mt-4 border-t pt-4 grid grid-cols-2 sm:grid-cols-3 gap-3 text-sm">
                  <div><div className="text-xs text-gray-400">Efectivo contado</div><div className="font-semibold">{money(shift.record.cash_counted)}</div></div>
                  <div><div className="text-xs text-gray-400">Diferencia</div><div className={`font-semibold ${shift.record.cash_diff < 0 ? 'text-red-600' : shift.record.cash_diff > 0 ? 'text-amber-600' : 'text-green-700'}`}>{money(shift.record.cash_diff)}</div></div>
                  <div><div className="text-xs text-gray-400">Cerró</div><div className="font-medium">{shift.record.closed_by_name || '—'}</div></div>
                </div>
              ) : (
                <div className="mt-4 border-t pt-4">
                  <label className="text-xs text-gray-600 block mb-1">Efectivo contado en caja</label>
                  <div className="flex items-end gap-3 flex-wrap">
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                      <input type="number" step="0.01" min="0" value={cash} onChange={e => setCash(e.target.value)}
                        placeholder="0.00"
                        className="border rounded-lg pl-7 pr-3 py-2 text-sm w-40 focus:outline-none focus:ring-2 focus:ring-primary"/>
                    </div>
                    <div className="text-sm">
                      <span className="text-gray-400">Esperado: </span><strong>{money(t.efectivo)}</strong>
                      <span className="text-gray-400 ml-3">Diferencia: </span>
                      <strong className={diff < 0 ? 'text-red-600' : diff > 0 ? 'text-amber-600' : 'text-green-700'}>{money(diff)}</strong>
                    </div>
                    <button onClick={cerrar} disabled={closing}
                      className="ml-auto bg-navy-900 text-white px-5 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
                      {closing ? 'Cerrando...' : '🔒 Cerrar turno'}
                    </button>
                  </div>
                  {shift.closed && !shift.record && (
                    <p className="text-xs text-amber-600 mt-2">El turno ya cerró por horario, pero aún puedes capturar el efectivo y dejar el corte.</p>
                  )}
                </div>
              )}
            </div>

            {/* Historial de cortes */}
            <div className="bg-white rounded-xl shadow overflow-hidden">
              <div className="px-4 py-3 border-b bg-gray-50"><h2 className="text-sm font-semibold text-gray-700">Cortes anteriores</h2></div>
              {closes.length === 0 ? (
                <p className="text-center text-gray-400 py-8 text-sm">Sin cortes registrados</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b">
                    <tr>{['Día','Ventas','Total','Efectivo','Diferencia','Cerró'].map(h => <th key={h} className="text-left px-4 py-2 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {closes.map(c => (
                      <tr key={c.id} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-2 capitalize">{fmtDate(c.business_date)}</td>
                        <td className="px-4 py-2">{c.total_orders}</td>
                        <td className="px-4 py-2 font-medium">{money(c.total)}</td>
                        <td className="px-4 py-2">{money(c.total_efectivo)}</td>
                        <td className={`px-4 py-2 ${c.cash_diff < 0 ? 'text-red-600' : c.cash_diff > 0 ? 'text-amber-600' : 'text-gray-500'}`}>{money(c.cash_diff)}</td>
                        <td className="px-4 py-2 text-xs text-gray-500">{c.closed_by_name || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Config hora de cierre */}
          <div className="bg-white rounded-xl shadow p-5 h-fit">
            <h2 className="text-sm font-semibold text-gray-700 mb-1">Hora de cierre</h2>
            <p className="text-xs text-gray-400 mb-3">Tras esta hora, el día se cierra solo y ya no acepta ventas.</p>
            <div className="flex items-end gap-2">
              <input type="time" value={closeTime} onChange={e => setCloseTime(e.target.value)}
                className="border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
              <button onClick={saveCloseTime} disabled={savingTime}
                className="bg-primary text-white px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
                {savingTime ? '...' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function Stat({ label, value, accent = 'text-gray-800' }) {
  return (
    <div className="bg-gray-50 rounded-lg px-3 py-2.5">
      <div className="text-xs text-gray-400">{label}</div>
      <div className={`text-lg font-bold ${accent}`}>{value}</div>
    </div>
  )
}
