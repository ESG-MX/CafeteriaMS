import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { descargarArchivo } from '../utils/descargas'
import { mensajeDeFallo } from '../utils/conexion'
import { money } from '../utils/formato'

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                     'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

function monthRange(year, month) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(year, month, 0).getDate()
  const to   = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return { from, to }
}
const fmtDay = s => new Date(String(s).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('es-MX', { weekday: 'short', day: '2-digit', month: 'short' })

export default function Ventas() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const now = new Date()

  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : session?.client_id || '')
  const [month,    setMonth]    = useState(now.getMonth() + 1)
  const [year,     setYear]     = useState(now.getFullYear())
  const [data,     setData]     = useState({ byDay: [], byProduct: [], byPayment: [], taxes: { subtotal: 0, iva: 0, total: 0 } })
  const [loading,  setLoading]  = useState(false)
  const [loadError, setLoadError] = useState('')
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const params = () => {
    const { from, to } = monthRange(year, month)
    const p = { from, to }
    if (clientId) p.client_id = clientId
    return p
  }

  const VACIO = { byDay: [], byProduct: [], byPayment: [], taxes: { subtotal: 0, iva: 0, total: 0 } }

  const load = async () => {
    if (isSuperAdmin && !clientId) { setData(VACIO); return }
    setLoading(true)
    setLoadError('')
    try {
      const { data } = await api.get('/orders/sales', { params: params() })
      setData({ byDay: data.byDay || [], byProduct: data.byProduct || [], byPayment: data.byPayment || [], taxes: data.taxes || VACIO.taxes })
    } catch (e) {
      /* 🚨 Sin catch, un fallo de red dejaba las cifras del periodo ANTERIOR en
         pantalla, sin decir nada: se leerían como las del periodo consultado.
         En un reporte de ventas eso es un número equivocado con apariencia de
         bueno. Mejor vacío y con aviso. */
      setData(VACIO)
      setLoadError(mensajeDeFallo(e))
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [clientId, month, year])

  const download = async () => {
    setDownloading(true)
    setDownloadError('')
    try {
      await descargarArchivo('/orders/sales/export', 'reporte_ventas.xlsx', { params: params() })
    } catch (e) {
      setDownloadError(e.message)
    } finally { setDownloading(false) }
  }

  const periodPedidos = data.byDay.reduce((s, d) => s + Number(d.pedidos), 0)
  const periodTotal   = data.byDay.reduce((s, d) => s + Number(d.total), 0)
  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 3 + i).reverse()
  const noClient = isSuperAdmin && !clientId

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-2xl font-bold text-gray-800">Ventas</h1>
        {!noClient && (
          <button onClick={download} disabled={downloading || loading}
            className="bg-navy-900 text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-50">
            {downloading ? 'Generando...' : '⬇️ Descargar Excel'}
          </button>
        )}
      </div>
      <p className="text-sm text-gray-500 mb-5">Ventas de la tiendita por día, producto y método de pago.</p>

      {loadError && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
          ⚠️ {loadError}
        </div>
      )}

      {downloadError && (
        <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm">
          {downloadError}
        </div>
      )}

      {/* Filtros */}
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

      {noClient ? (
        <div className="text-center py-16 text-gray-400">Selecciona una unidad retail</div>
      ) : (
        <>
          {/* Tarjetas */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-6 max-w-2xl">
            <div className="bg-white rounded-xl shadow p-5">
              <div className="text-xs text-gray-500 uppercase tracking-wider font-medium mb-1">Pedidos del mes</div>
              <div className="text-3xl font-bold text-navy-900">{periodPedidos}</div>
            </div>
            <div className="bg-white rounded-xl shadow p-5">
              <div className="text-xs text-gray-500 uppercase tracking-wider font-medium mb-1">Total vendido</div>
              <div className="text-3xl font-bold text-primary">{money(periodTotal)}</div>
            </div>
          </div>

          {/* Desglose de IVA (precios con IVA incluido) */}
          <div className="bg-white rounded-xl shadow p-4 mb-6 max-w-2xl">
            <div className="text-xs text-gray-500 uppercase tracking-wider font-medium mb-2">Desglose de IVA <span className="normal-case text-gray-400">(IVA incluido en el precio)</span></div>
            <div className="grid grid-cols-3 gap-3 text-center">
              <div>
                <div className="text-xs text-gray-400">Subtotal</div>
                <div className="text-lg font-semibold text-gray-700">{money(data.taxes.subtotal)}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400">IVA</div>
                <div className="text-lg font-semibold text-amber-600">{money(data.taxes.iva)}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400">Total</div>
                <div className="text-lg font-bold text-navy-900">{money(data.taxes.total)}</div>
              </div>
            </div>
          </div>

          {loading ? (
            <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
          ) : periodPedidos === 0 ? (
            <div className="bg-white rounded-xl shadow text-center py-12 text-gray-400 text-sm">
              Sin ventas registradas en este período.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 max-w-5xl">
              {/* Por día */}
              <div className="bg-white rounded-xl shadow overflow-hidden">
                <div className="px-4 py-3 border-b bg-gray-50"><h2 className="text-sm font-semibold text-gray-700">Por día</h2></div>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b"><tr>
                    <th className="text-left px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Día</th>
                    <th className="text-center px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Pedidos</th>
                    <th className="text-right px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Total</th>
                  </tr></thead>
                  <tbody>
                    {data.byDay.map(d => (
                      <tr key={d.dia} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-2 capitalize">{fmtDay(d.dia)}</td>
                        <td className="px-4 py-2 text-center">{d.pedidos}</td>
                        <td className="px-4 py-2 text-right font-medium">{money(d.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Por producto */}
              <div className="bg-white rounded-xl shadow overflow-hidden">
                <div className="px-4 py-3 border-b bg-gray-50"><h2 className="text-sm font-semibold text-gray-700">Productos más vendidos</h2></div>
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 border-b"><tr>
                    <th className="text-left px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Producto</th>
                    <th className="text-center px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Cant.</th>
                    <th className="text-right px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Total</th>
                  </tr></thead>
                  <tbody>
                    {data.byProduct.map(p => (
                      <tr key={p.name} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-2">{p.name}</td>
                        <td className="px-4 py-2 text-center">{p.cantidad}</td>
                        <td className="px-4 py-2 text-right font-medium">{money(p.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Por método de pago */}
              <div className="bg-white rounded-xl shadow overflow-hidden">
                <div className="px-4 py-3 border-b bg-gray-50"><h2 className="text-sm font-semibold text-gray-700">Por método de pago</h2></div>
                <table className="w-full text-sm">
                  <tbody>
                    {data.byPayment.map(p => (
                      <tr key={p.payment_method} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-2 capitalize font-medium">{p.payment_method || '—'}</td>
                        <td className="px-4 py-2 text-center text-gray-500">{p.pedidos} pedidos</td>
                        <td className="px-4 py-2 text-right font-medium">{money(p.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
