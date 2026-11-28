import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { money } from '../utils/formato'
import useCerrarConEsc from '../hooks/useCerrarConEsc'


// ── Modal alta / edición ──────────────────────────────────────────
function ProductModal({ product, clientId, onClose, onSave }) {
  useCerrarConEsc(onClose)
  const [form, setForm] = useState(product || { name: '', category: '', price: '', stock: 0, min_stock: 0, tax_rate: 16, description: '', active: 1 })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  // Precio: hasta 3 enteros y 2 decimales (máx 999.99); no permite vacío ni caracteres extra
  const onPriceChange = e => {
    const v = e.target.value
    if (v === '' || /^\d{0,3}(\.\d{0,2})?$/.test(v)) setForm({ ...form, price: v })
  }

  const save = async () => {
    if (!form.name.trim()) return setError('El nombre es requerido')
    if (!(Number(form.price) > 0)) return setError('El precio debe ser mayor a 0')
    setSaving(true); setError('')
    try {
      if (product?.id) await api.put(`/products/${product.id}`, form)
      else await api.post('/products', { ...form, client_id: clientId })
      onSave()
    } catch (e) {
      setError(e.response?.data?.error || 'Error al guardar')
    } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
        <h2 className="text-lg font-bold mb-4">{product?.id ? 'Editar' : 'Nuevo'} producto</h2>
        <div className="flex flex-col gap-3">
          <div>
            <label className="text-xs text-gray-600 block mb-1">Nombre *</label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-600 block mb-1">Categoría</label>
              <input list="cat-suggest" value={form.category || ''} onChange={e => setForm({ ...form, category: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
              <datalist id="cat-suggest">
                {['Bebidas','Refrescos','Botanas','Papas','Galletas','Dulces','Chocolates','Bebidas calientes','Snacks','Lácteos','Panadería','Otros'].map(c => <option key={c} value={c}/>)}
              </datalist>
            </div>
            <div>
              <label className="text-xs text-gray-600 block mb-1">Precio *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                <input type="number" step="0.01" min="0.01" max="999.99" value={form.price}
                  onChange={onPriceChange}
                  className="w-full border rounded-lg pl-7 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-600 block mb-1">Inventario (stock)</label>
              <input type="number" min="0" value={form.stock}
                onChange={e => setForm({ ...form, stock: Math.max(0, +e.target.value) })}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
            </div>
            <div>
              <label className="text-xs text-gray-600 block mb-1">Mínimo (alerta)</label>
              <input type="number" min="0" value={form.min_stock ?? 0}
                onChange={e => setForm({ ...form, min_stock: Math.max(0, +e.target.value) })}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
              <p className="text-[11px] text-gray-400 mt-0.5">Avisa cuando el stock baje a este número (0 = sin alerta)</p>
            </div>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-1">IVA</label>
            <select value={form.tax_rate ?? 16} onChange={e => setForm({ ...form, tax_rate: +e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary">
              <option value={16}>16%</option>
              <option value={8}>8%</option>
              <option value={0}>0% (exento)</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-1">Descripción</label>
            <textarea value={form.description || ''} onChange={e => setForm({ ...form, description: e.target.value })}
              rows={2} className="w-full border rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary"/>
          </div>
          {product?.id && (
            <div>
              <label className="text-xs text-gray-600 block mb-1">Estado</label>
              <select value={form.active} onChange={e => setForm({ ...form, active: +e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm">
                <option value={1}>Activo</option><option value={0}>Inactivo</option>
              </select>
            </div>
          )}
          {error && <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}
        </div>
        <div className="flex gap-2 justify-end mt-5">
          <button onClick={onClose} className="px-4 py-2 rounded-lg border text-sm">Cancelar</button>
          <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-primary text-white text-sm disabled:opacity-50">
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}

// ── Página principal ──────────────────────────────────────────────
export default function Productos() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'

  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : session?.client_id || '')
  const [products, setProducts] = useState([])
  const [loading,  setLoading]  = useState(false)
  const [showInactive, setShowInactive] = useState(false)
  const [q, setQ] = useState('')
  const [catFilter, setCatFilter] = useState('')
  const [modal, setModal] = useState(null)

  // super_admin: solo unidades retail

  const load = async (cid = clientId) => {
    if (!cid) { setProducts([]); return }
    setLoading(true)
    try {
      const { data } = await api.get('/products', { params: { client_id: cid, all: 1 } })
      setProducts(data)
    } finally { setLoading(false) }
  }
  useEffect(() => { setProducts([]); load(clientId) }, [clientId])

  const adjustStock = async (p, delta) => {
    const { data } = await api.put(`/products/${p.id}/stock`, { delta })
    setProducts(prev => prev.map(x => x.id === p.id ? { ...x, stock: data.stock } : x))
  }

  const remove = async (p) => {
    if (!confirm(`¿Dar de baja "${p.name}"? Se conserva por si tiene ventas en historial.`)) return
    await api.delete(`/products/${p.id}`)
    load()
  }

  const inactiveCount = products.filter(p => !p.active).length
  // Categorías existentes (activas) para los chips de filtro
  const categories = [...new Set(products.filter(p => p.active && p.category).map(p => p.category.trim()))].sort()
  // Inventario bajo: cada producto contra SU mínimo (0 = sin alerta), o agotado
  const isLow = p => p.active && ((p.min_stock > 0 && p.stock <= p.min_stock) || p.stock <= 0)
  const lowStock = products.filter(isLow)

  const visible = (showInactive ? products : products.filter(p => p.active))
    .filter(p => catFilter ? (p.category || '').trim() === catFilter : true)
    .filter(p => p.name.toLowerCase().includes(q.trim().toLowerCase()) ||
                 (p.category || '').toLowerCase().includes(q.trim().toLowerCase()))

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-2xl font-bold text-gray-800">Productos</h1>
        {clientId && (
          <button onClick={() => setModal({ product: null })}
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium">+ Nuevo producto</button>
        )}
      </div>
      <p className="text-sm text-gray-500 mb-5">Catálogo e inventario de la tiendita.</p>

      {/* Selector de empresa retail (super_admin) */}
      {isSuperAdmin && (
        <div className="bg-white rounded-xl shadow p-4 mb-4 max-w-xs">
          <label className="text-xs text-gray-600 block mb-1">Unidad retail</label>
          <ClientSearchSelect
            clients={clients}
            value={clientId}
            onChange={c => setClientId(c ? String(c.id) : '')}
            placeholder="— Seleccionar tiendita —"
          />
        </div>
      )}

      {!clientId ? (
        <div className="text-center py-16 text-gray-400">
          {isSuperAdmin ? 'Selecciona una unidad retail para ver sus productos' : 'Sin empresa asignada'}
        </div>
      ) : (
        <>
          {/* Alerta de inventario bajo (cada producto contra su mínimo) */}
          {lowStock.length > 0 && (
            <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-sm text-amber-800 flex items-start gap-2">
              <span className="mt-0.5">⚠️</span>
              <span>
                <strong>{lowStock.length} producto(s) con inventario bajo</strong>:{' '}
                {lowStock.slice(0, 6).map(p => `${p.name} (${p.stock})`).join(', ')}
                {lowStock.length > 6 ? '…' : ''}. Conviene resurtir.
              </span>
            </div>
          )}

          <div className="mb-3 flex items-center justify-between gap-3 flex-wrap">
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar producto o categoría..."
              className="border rounded-lg px-3 py-2 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-primary"/>
            <div className="flex items-center gap-4">
              {inactiveCount > 0 && (
                <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
                  <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="accent-primary"/>
                  Mostrar inactivos ({inactiveCount})
                </label>
              )}
              <span className="text-xs text-gray-400">{visible.length} de {products.length}</span>
            </div>
          </div>

          {/* Chips de categoría */}
          {categories.length > 0 && (
            <div className="mb-4 flex items-center gap-2 flex-wrap">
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

          <div className="bg-white rounded-xl shadow overflow-hidden">
            {loading ? (
              <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
            ) : visible.length === 0 ? (
              <div className="text-center py-10 text-gray-400 text-sm">
                {products.length === 0 ? 'Aún no hay productos. Agrega el primero.' : 'Sin coincidencias'}
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b">
                  <tr>
                    {['Producto', 'Categoría', 'Precio', 'IVA', 'Inventario', 'Estado', 'Acciones'].map(h =>
                      <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(p => (
                    <tr key={p.id} className={`border-b hover:bg-gray-50 ${p.active ? '' : 'bg-gray-50/60'}`}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-800">{p.name}</div>
                        {p.description && <div className="text-xs text-gray-400 truncate max-w-xs">{p.description}</div>}
                      </td>
                      <td className="px-4 py-3 text-gray-500">{p.category || '—'}</td>
                      <td className="px-4 py-3 font-semibold text-primary">{money(p.price)}</td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{p.tax_rate ?? 16}%</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          <button onClick={() => adjustStock(p, -1)}
                            className="w-6 h-6 rounded border text-gray-500 hover:bg-gray-100 leading-none">−</button>
                          <span className={`w-10 text-center font-mono font-medium ${p.stock <= 0 ? 'text-red-500' : isLow(p) ? 'text-amber-600' : 'text-gray-700'}`}>
                            {p.stock}
                          </span>
                          <button onClick={() => adjustStock(p, +1)}
                            className="w-6 h-6 rounded border text-gray-500 hover:bg-gray-100 leading-none">+</button>
                        </div>
                        {p.min_stock > 0 && <div className="text-[10px] text-gray-400 mt-0.5 pl-7">mín {p.min_stock}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${p.active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                          {p.active ? 'Activo' : 'Inactivo'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <button onClick={() => setModal({ product: p })} className="text-primary hover:underline text-xs">Editar</button>
                          {p.active
                            ? <button onClick={() => remove(p)} className="text-gray-400 hover:text-gray-600 text-xs">Dar de baja</button>
                            : <button onClick={() => api.put(`/products/${p.id}`, { ...p, active: 1 }).then(() => load())} className="text-green-600 hover:underline text-xs">Reactivar</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      {modal && (
        <ProductModal
          product={modal.product}
          clientId={clientId}
          onClose={() => setModal(null)}
          onSave={() => { setModal(null); load() }}
        />
      )}
    </div>
  )
}
