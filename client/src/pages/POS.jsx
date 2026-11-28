import { useState, useEffect, useRef } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import useUnidad from '../hooks/useUnidad'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { printRetailTicket } from '../utils/printer'
import PrinterSelect from '../components/PrinterSelect'
import { money } from '../utils/formato'
import { TIMEOUT_COBRO, mensajeDeFallo, esFalloDeRed, ESTADOS, nuevaClave } from '../utils/conexion'
import useConexion from '../hooks/useConexion'


export default function POS() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'

  // Unidades retail: solo super_admin elige; los demas operan la suya.
  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : session?.client_id || '')
  const [products, setProducts] = useState([])
  const [loading,  setLoading]  = useState(false)
  const [q, setQ] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [cart, setCart] = useState([])           // [{ product_id, name, unit_price, quantity, stock }]
  const [payment, setPayment] = useState('efectivo')
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState(null)
  const [toastMal, setToastMal] = useState(false)   // el aviso es un fallo, no un éxito
  const { estado: estadoRed } = useConexion()
  /* Clave de idempotencia del intento de venta. Se genera al primer clic en
     Cobrar y se REPITE si el cajero reintenta tras un timeout: el servidor
     devuelve la misma venta en vez de crear otra.
     Se descarta al cerrar la venta o al cambiar el carrito — ahí ya es otra. */
  const idemRef = useRef(null)

  /* Nombre y preferencia de impresión de la tiendita, para el ticket. Si la
     config no carga se imprime igual —con el nombre de la sesión y en modo
     silencioso—: quedarse sin ticket sería peor que uno con menos datos. */
  const { unidad } = useUnidad(clientId)
  const clientCfg = {
    name: unidad?.name || session?.client_name || '',
    silent_print: unidad ? (unidad.impresionSilenciosa ? 1 : 0) : 1,
  }

  const loadProducts = async () => {
    if (!clientId) { setProducts([]); return }
    setLoading(true)
    try {
      const { data } = await api.get('/products', { params: { client_id: clientId } })
      setProducts(data)
    } finally { setLoading(false) }
  }
  useEffect(() => { setCart([]); loadProducts() }, [clientId])

  // Estado del turno: si está cerrado, no se puede cobrar
  const [shift, setShift] = useState(null)
  const loadShift = () => {
    if (!clientId) { setShift(null); return }
    api.get('/orders/shift', { params: { client_id: clientId } }).then(r => setShift(r.data)).catch(() => setShift(null))
  }
  useEffect(() => { loadShift() }, [clientId])

  const addToCart = (p) => {
    if (p.stock <= 0) return
    idemRef.current = null
    setCart(prev => {
      const found = prev.find(x => x.product_id === p.id)
      if (found) {
        if (found.quantity >= p.stock) {           // no exceder el inventario
          setToast(`Solo hay ${p.stock} de ${p.name} en inventario`)
          setTimeout(() => setToast(null), 2500)
          return prev
        }
        return prev.map(x => x.product_id === p.id ? { ...x, quantity: x.quantity + 1 } : x)
      }
      return [...prev, { product_id: p.id, name: p.name, unit_price: Number(p.price), quantity: 1, stock: p.stock, tax_rate: p.tax_rate ?? 16 }]
    })
  }
  // Cambiar el carrito hace que sea OTRA venta: la clave anterior ya no aplica
  const setQty = (pid, qty) => (idemRef.current = null, setCart(prev =>
    qty <= 0 ? prev.filter(x => x.product_id !== pid)
             : prev.map(x => x.product_id === pid ? { ...x, quantity: Math.min(qty, x.stock) } : x)))
  const removeItem = (pid) => { idemRef.current = null; setCart(prev => prev.filter(x => x.product_id !== pid)) }

  const total = cart.reduce((s, x) => s + x.unit_price * x.quantity, 0)

  const cobrar = async () => {
    if (cart.length === 0) return
    setSaving(true)
    const ticketItems = cart.map(x => ({ product_id: x.product_id, name: x.name, unit_price: x.unit_price, quantity: x.quantity, tax_rate: x.tax_rate }))
    const ticketTotal = total
    // Misma clave en el reintento: es el mismo cobro, no uno nuevo
    if (!idemRef.current) idemRef.current = nuevaClave()
    try {
      const { data } = await api.post('/orders', {
        client_id: clientId,
        payment_method: payment,
        source: 'pos',
        items: ticketItems,
        client_request_id: idemRef.current,
      }, { timeout: TIMEOUT_COBRO })
      // Imprime el ticket (QZ Tray silencioso si está configurado; si no, popup)
      printRetailTicket({
        clientName: clientCfg.name,
        items: ticketItems,
        total: ticketTotal,
        payment,
        orderId: data.id,
        timestamp: Date.now(),
        logoUrl: window.location.origin + '/logo-horizontal.png',
      }, { silent: clientCfg.silent_print !== 0 }).catch(() => {})

      /* Si el servidor la reconoció como repetida, decirlo: anunciar "venta
         registrada" haría creer que se cobró dos veces. */
      setToastMal(false)
      setToast(data.duplicada
        ? `Esta venta ya estaba registrada — Folio #${data.id}. No se cobró de nuevo.`
        : `Venta registrada: ${money(ticketTotal)} (${payment}) — Folio #${data.id}`)
      idemRef.current = null
      setCart([])
      loadProducts()                 // refresca stock
      setTimeout(() => setToast(null), 3500)
    } catch (e) {
      /* 🚨 El mensaje NO afirma que la venta falló: con un timeout la petición
         pudo llegar. Reintentar es seguro porque va la MISMA clave — el
         servidor devuelve la venta que ya existe en vez de duplicarla. */
      setToast(mensajeDeFallo(e))
      setToastMal(true)
      setTimeout(() => setToast(null), esFalloDeRed(e) ? 7000 : 4000)
    } finally { setSaving(false) }
  }

  const categories = [...new Set(products.filter(p => p.category).map(p => p.category.trim()))].sort()
  const visible = products
    .filter(p => catFilter ? (p.category || '').trim() === catFilter : true)
    .filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase()) ||
                 (p.category || '').toLowerCase().includes(q.trim().toLowerCase()))

  const noClient = isSuperAdmin && !clientId

  return (
    <div>
      <div className="flex items-center justify-between mb-1 gap-3 flex-wrap">
        <h1 className="text-2xl font-bold text-gray-800">Punto de venta</h1>
        <div className="flex items-center gap-3">
          <PrinterSelect />
          {isSuperAdmin && (
            <div className="w-60">
              <ClientSearchSelect clients={clients} value={clientId}
                onChange={c => setClientId(c ? String(c.id) : '')} placeholder="— Seleccionar tiendita —"/>
            </div>
          )}
        </div>
      </div>
      <p className="text-sm text-gray-500 mb-4">Registra la venta: elige productos, cobra y descuenta inventario.</p>

      {toast && (
        <div className={`mb-4 border rounded-lg px-4 py-2.5 text-sm ${toastMal
          ? 'bg-red-50 border-red-200 text-red-700'
          : 'bg-green-50 border-green-200 text-green-700'}`}>
          {toastMal ? '⚠️' : '✅'} {toast}
        </div>
      )}

      {/* Enlace con la central: permanente, igual que en Scanner */}
      {estadoRed !== ESTADOS.linea && (
        <div className={`mb-4 border rounded-lg px-4 py-2.5 text-sm ${estadoRed === ESTADOS.sinServicio
          ? 'bg-red-50 border-red-200 text-red-700'
          : 'bg-amber-50 border-amber-200 text-amber-700'}`}>
          📡 {estadoRed === ESTADOS.sinServicio
            ? 'Sin conexión con la central. Las ventas no se están registrando.'
            : 'La central responde lento. Cobrar puede tardar.'}
        </div>
      )}

      {shift?.closed && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
          🔒 <strong>Turno cerrado.</strong> {shift.record ? 'El corte de hoy ya se cerró.' : `La tiendita cerró su turno (hora de cierre ${shift.close_time}).`} No se pueden registrar más ventas de hoy.
        </div>
      )}

      {noClient ? (
        <div className="text-center py-16 text-gray-400">Selecciona una unidad retail</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Catálogo */}
          <div className="lg:col-span-2">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto..."
              className="w-full border rounded-lg px-3 py-2 text-sm mb-3 focus:outline-none focus:ring-2 focus:ring-primary"/>
            {categories.length > 0 && (
              <div className="mb-3 flex items-center gap-2 flex-wrap">
                <button onClick={() => setCatFilter('')}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${!catFilter ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40'}`}>
                  Todas
                </button>
                {categories.map(c => (
                  <button key={c} onClick={() => setCatFilter(c)}
                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${catFilter === c ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40'}`}>
                    {c}
                  </button>
                ))}
              </div>
            )}
            {loading ? (
              <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
            ) : visible.length === 0 ? (
              <div className="text-center py-10 text-gray-400 text-sm">No hay productos. Agrégalos en la pestaña Productos.</div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {visible.map(p => (
                  <button key={p.id} onClick={() => addToCart(p)} disabled={p.stock <= 0}
                    className="bg-white rounded-xl shadow p-4 text-left hover:shadow-md hover:border-primary border border-transparent transition disabled:opacity-50 disabled:cursor-not-allowed">
                    <div className="font-medium text-gray-800 text-sm leading-snug">{p.name}</div>
                    <div className="text-xs text-gray-400 mb-2">{p.category || '—'}</div>
                    <div className="flex items-center justify-between">
                      <span className="text-lg font-bold text-primary">{money(p.price)}</span>
                      <span className={`text-xs ${p.stock <= 0 ? 'text-red-500' : (p.min_stock > 0 && p.stock <= p.min_stock) ? 'text-amber-600' : 'text-gray-400'}`}>
                        {p.stock <= 0 ? 'Agotado' : `${p.stock} disp.`}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Carrito */}
          <div className="bg-white rounded-xl shadow p-5 h-fit lg:sticky lg:top-4">
            <h2 className="text-sm font-semibold text-gray-700 mb-3">🧾 Venta actual</h2>
            {cart.length === 0 ? (
              <p className="text-sm text-gray-400 text-center py-8">Toca un producto para agregarlo</p>
            ) : (
              <div className="flex flex-col gap-2 mb-4 max-h-80 overflow-auto">
                {cart.map(x => (
                  <div key={x.product_id} className="flex items-center gap-2 text-sm border-b pb-2">
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-gray-800 truncate">{x.name}</div>
                      <div className="text-xs text-gray-400">{money(x.unit_price)} c/u</div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setQty(x.product_id, x.quantity - 1)}
                        className="w-6 h-6 rounded border text-gray-500 hover:bg-gray-100 leading-none">−</button>
                      <span className="w-7 text-center font-mono">{x.quantity}</span>
                      <button onClick={() => setQty(x.product_id, x.quantity + 1)}
                        disabled={x.quantity >= x.stock}
                        title={x.quantity >= x.stock ? `Máximo ${x.stock} en inventario` : ''}
                        className="w-6 h-6 rounded border text-gray-500 hover:bg-gray-100 leading-none disabled:opacity-30 disabled:cursor-not-allowed">+</button>
                    </div>
                    <span className="w-16 text-right font-medium">{money(x.unit_price * x.quantity)}</span>
                    <button onClick={() => removeItem(x.product_id)} className="text-red-400 hover:text-red-600 text-xs">✕</button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between mb-3">
              <span className="text-sm text-gray-500">Total</span>
              <span className="text-2xl font-bold text-navy-900">{money(total)}</span>
            </div>

            <label className="text-xs text-gray-600 block mb-1">Método de pago</label>
            <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm mb-4">
              {['efectivo', 'tarjeta'].map(m => (
                <button key={m} onClick={() => setPayment(m)}
                  className={`flex-1 py-2 font-medium capitalize transition-colors ${payment === m ? 'bg-primary text-white' : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                  {m === 'efectivo' ? '💵 Efectivo' : '💳 Tarjeta'}
                </button>
              ))}
            </div>

            <button onClick={cobrar} disabled={cart.length === 0 || saving || shift?.closed}
              className="w-full py-3 bg-green-600 hover:bg-green-700 text-white font-semibold rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed">
              {shift?.closed ? '🔒 Turno cerrado' : saving ? 'Registrando...' : `Cobrar ${money(total)}`}
            </button>
            {cart.length > 0 && (
              <button onClick={() => setCart([])} className="w-full mt-2 py-1.5 text-gray-400 hover:text-gray-600 text-xs">
                Vaciar venta
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
