// Dashboard de tiendita (retail): ventas, top productos e inventario bajo.
import { useState, useEffect } from 'react'
import api from '../../api'
import useClients from '../../hooks/useClients'
import { useAuth } from '../../context/AuthContext'
import ClientSearchSelect from '../../components/ClientSearchSelect'
import KpiCard from '../../components/KpiCard'
import { money as fmt } from '../../utils/formato'
import { M, tiene } from '../../context/modulos'

export default function RetailDashboard() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const now = new Date()
  const pad = n => String(n).padStart(2, '0')
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  const monthFrom = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const monthTo = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(lastDay)}`

  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(
    isSuperAdmin ? (tiene(session?.client_type, M.RETAIL) ? String(session.client_id) : '') : String(session?.client_id || '')
  )
  const [sales,    setSales]    = useState({ byDay: [], byProduct: [], byPayment: [] })
  const [products, setProducts] = useState([])
  const [recent,   setRecent]   = useState([])
  const [loading,  setLoading]  = useState(false)

  const load = async () => {
    if (isSuperAdmin && !clientId) { setSales({ byDay: [], byProduct: [], byPayment: [] }); setProducts([]); setRecent([]); return }
    setLoading(true)
    const params = { from: monthFrom, to: monthTo, ...(clientId ? { client_id: clientId } : {}) }
    try {
      const [s, p, o] = await Promise.all([
        api.get('/orders/sales', { params }),
        api.get('/products', { params: { client_id: clientId } }),
        api.get('/orders', { params }),
      ])
      setSales(s.data); setProducts(p.data); setRecent((o.data || []).slice(0, 8))
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [clientId])

  const todayRow  = sales.byDay.find(d => String(d.dia).slice(0, 10) === today)
  const ventasHoy = todayRow ? Number(todayRow.total) : 0
  const pedidosHoy = todayRow ? Number(todayRow.pedidos) : 0
  const mesTotal  = sales.byDay.reduce((s, d) => s + Number(d.total), 0)
  const mesPedidos = sales.byDay.reduce((s, d) => s + Number(d.pedidos), 0)
  const lowStock  = products.filter(p => p.active && ((p.min_stock > 0 && p.stock <= p.min_stock) || p.stock <= 0))
  const topProducts = sales.byProduct.slice(0, 5)
  const fmtHora = s => new Date(s).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })

  const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
  const noClient = isSuperAdmin && !clientId

  return (
    <div>
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">🛒 Tiendita</h1>
          <p className="text-sm text-gray-400 mt-0.5">{MONTH_NAMES[now.getMonth()]} {now.getFullYear()}</p>
        </div>
        {isSuperAdmin && (
          <div className="w-64">
            <ClientSearchSelect clients={clients} value={clientId}
              onChange={c => setClientId(c ? String(c.id) : '')} placeholder="— Seleccionar tiendita —"/>
          </div>
        )}
      </div>

      {noClient ? (
        <div className="text-center py-20 text-gray-400">Selecciona una unidad retail</div>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
            <KpiCard label="Ventas hoy"   value={fmt(ventasHoy)}  sub={`${pedidosHoy} pedido(s)`} accent="text-primary"/>
            <KpiCard label="Total del mes" value={fmt(mesTotal)}   sub={`${mesPedidos} pedido(s)`} accent="text-green-600"/>
            <KpiCard label="Productos"     value={products.filter(p => p.active).length} sub="activos en catálogo" accent="text-navy-900"/>
            <KpiCard label="Inventario bajo" value={lowStock.length} sub="bajo su mínimo" accent={lowStock.length ? 'text-amber-600' : 'text-gray-400'}/>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Más vendidos */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-5 py-3 border-b"><h2 className="text-sm font-semibold text-gray-700">Más vendidos (mes)</h2></div>
              {loading ? <p className="text-center text-gray-400 py-8 text-sm">Cargando...</p>
                : topProducts.length === 0 ? <p className="text-center text-gray-400 py-8 text-sm">Sin ventas este mes</p>
                : (
                <table className="w-full text-sm">
                  <tbody>
                    {topProducts.map((p, i) => (
                      <tr key={p.name} className="border-b last:border-0">
                        <td className="px-5 py-2.5 text-gray-400 w-8">{i + 1}</td>
                        <td className="px-2 py-2.5 font-medium text-gray-800">{p.name}</td>
                        <td className="px-2 py-2.5 text-center text-gray-500">{p.cantidad}</td>
                        <td className="px-5 py-2.5 text-right font-semibold text-primary">{fmt(p.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {/* Inventario bajo */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              <div className="px-5 py-3 border-b"><h2 className="text-sm font-semibold text-gray-700">⚠️ Inventario bajo</h2></div>
              {lowStock.length === 0 ? <p className="text-center text-gray-400 py-8 text-sm">Todo el inventario está bien 👍</p>
                : (
                <div className="divide-y">
                  {lowStock.map(p => (
                    <div key={p.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                      <span className="font-medium text-gray-800">{p.name}</span>
                      <span className={`font-mono font-semibold ${p.stock <= 0 ? 'text-red-500' : 'text-amber-600'}`}>
                        {p.stock <= 0 ? 'Agotado' : `${p.stock} restantes`}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Actividad reciente */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden lg:col-span-2">
              <div className="px-5 py-3 border-b"><h2 className="text-sm font-semibold text-gray-700">Ventas recientes</h2></div>
              {recent.length === 0 ? <p className="text-center text-gray-400 py-8 text-sm">Sin ventas registradas</p>
                : (
                <div className="divide-y">
                  {recent.map(o => (
                    <div key={o.id} className="flex items-center justify-between px-5 py-2.5 text-sm">
                      <div className="min-w-0">
                        <span className="font-mono text-xs text-gray-400 mr-2">#{o.id}</span>
                        <span className="text-gray-700">{o.items.map(it => `${it.quantity}×${it.name}`).join(', ')}</span>
                      </div>
                      <div className="text-right shrink-0 ml-3">
                        <div className="font-semibold text-gray-800">{fmt(o.total)}</div>
                        <div className="text-xs text-gray-400 capitalize">{o.payment_method} · {fmtHora(o.created_at)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
