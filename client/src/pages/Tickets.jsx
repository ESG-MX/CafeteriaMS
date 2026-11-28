import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import useUnidad from '../hooks/useUnidad'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { printRetailTicket } from '../utils/printer'
import { money } from '../utils/formato'
import { mensajeDeFallo } from '../utils/conexion'

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                     'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

function monthRange(year, month) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(year, month, 0).getDate()
  const to   = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return { from, to }
}
const fmtDateTime = s => new Date(s).toLocaleString('es-MX', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
})

export default function Tickets() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const now = new Date()

  // Unidades retail: solo super_admin elige; los demas operan la suya.
  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : session?.client_id || '')
  const [month,    setMonth]    = useState(now.getMonth() + 1)
  const [year,     setYear]     = useState(now.getFullYear())
  const [orders,   setOrders]   = useState([])
  const [loading,  setLoading]  = useState(false)
  const [loadError, setLoadError] = useState('')


  /* Nombre y preferencia de impresión de la tiendita, para reimprimir el
     ticket. Si la config no carga se imprime igual: quedarse sin ticket sería
     peor que uno con menos datos. */
  const { unidad } = useUnidad(clientId)
  const clientCfg = {
    name: unidad?.name || session?.client_name || '',
    silent_print: unidad ? (unidad.impresionSilenciosa ? 1 : 0) : 1,
  }

  const load = async () => {
    if (isSuperAdmin && !clientId) { setOrders([]); return }
    setLoading(true)
    try {
      const { from, to } = monthRange(year, month)
      const { data } = await api.get('/orders', { params: { client_id: clientId || undefined, from, to } })
      setOrders(data)
      setLoadError('')
    } catch (e) {
      // Sin catch quedaban los tickets del mes anterior como si fueran de este
      setOrders([])
      setLoadError(mensajeDeFallo(e))
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [clientId, month, year])

  const reprint = (o) => {
    printRetailTicket({
      clientName: clientCfg.name,
      items: o.items,
      total: o.total,
      payment: o.payment_method,
      orderId: o.id,
      timestamp: o.created_at,
      logoUrl: window.location.origin + '/logo-horizontal.png',
    }, { silent: clientCfg.silent_print !== 0 }).catch(() => {})
  }

  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 3 + i).reverse()
  const noClient = isSuperAdmin && !clientId
  const totalPeriodo = orders.reduce((s, o) => s + Number(o.total), 0)

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-800 mb-1">Tickets</h1>
      <p className="text-sm text-gray-500 mb-5">Historial de ventas de la tiendita. Puedes reimprimir cualquier ticket.</p>

      <div className="flex items-end gap-3 mb-5 flex-wrap">
        {isSuperAdmin && (
          <div className="w-64">
            <label className="text-xs text-gray-600 block mb-1">Unidad retail</label>
            <ClientSearchSelect clients={clients} value={clientId}
              onChange={c => setClientId(c ? String(c.id) : '')} placeholder="— Seleccionar tiendita —"/>
          </div>
        )}
        <div>
          <label className="text-xs text-gray-600 block mb-1">Mes</label>
          <select value={month} onChange={e => setMonth(Number(e.target.value))}
            className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
            {MONTH_NAMES.map((m, i) => <option key={i+1} value={i+1}>{m}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-600 block mb-1">Año</label>
          <select value={year} onChange={e => setYear(Number(e.target.value))}
            className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      {loadError && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
          ⚠️ {loadError}
        </div>
      )}

      {noClient ? (
        <div className="text-center py-16 text-gray-400">Selecciona una unidad retail</div>
      ) : loading ? (
        <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
      ) : orders.length === 0 ? (
        <div className="bg-white rounded-xl shadow text-center py-12 text-gray-400 text-sm">
          Sin tickets en este período.
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow overflow-hidden">
          <div className="px-4 py-2.5 border-b bg-gray-50 flex items-center justify-between">
            <span className="text-xs text-gray-500">{orders.length} ticket(s)</span>
            <span className="text-sm font-semibold text-navy-900">{money(totalPeriodo)}</span>
          </div>
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                {['Folio','Fecha','Productos','Pago','Total',''].map(h =>
                  <th key={h} className="text-left px-4 py-2.5 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {orders.map(o => (
                <tr key={o.id} className="border-b hover:bg-gray-50 align-top">
                  <td className="px-4 py-3 font-mono text-xs">#{o.id}</td>
                  <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{fmtDateTime(o.created_at)}</td>
                  <td className="px-4 py-3 text-xs text-gray-600">
                    {o.items.map((it, i) => (
                      <div key={i}>{it.quantity} × {it.name}</div>
                    ))}
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600 capitalize">
                      {o.payment_method}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-semibold">{money(o.total)}</td>
                  <td className="px-4 py-3">
                    <button onClick={() => reprint(o)} className="text-primary hover:underline text-xs">🖨️ Reimprimir</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
