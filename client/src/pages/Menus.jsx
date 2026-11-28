import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { money } from '../utils/formato'
import useCerrarConEsc from '../hooks/useCerrarConEsc'

const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

// Tiempos del menú (course). El valor crudo va a la BD; la etiqueta es visual.
const COURSES = [
  { value: 'entrada',      label: 'Entrada' },
  { value: 'sopa',         label: 'Sopa' },
  { value: 'plato_fuerte', label: 'Plato fuerte' },
  { value: 'guarnicion',   label: 'Guarnición' },
  { value: 'postre',       label: 'Postre' },
  { value: 'bebida',       label: 'Bebida' },
]
const courseLabel = c => COURSES.find(x => x.value === c)?.label || c
const courseRank  = c => { const i = COURSES.findIndex(x => x.value === c); return i < 0 ? 99 : i }

// ── Editor de opciones (desglose por tiempo) de un menú existente ──
function OptionsEditor({ menuId }) {
  const [opts, setOpts]   = useState([])
  const [course, setCourse] = useState('plato_fuerte')
  const [name, setName]   = useState('')
  const [adding, setAdding] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true)
    try { setOpts((await api.get(`/menus/${menuId}/options`, { params: { all: 1 } })).data) }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, [menuId])

  const add = async () => {
    if (!name.trim()) return
    setAdding(true)
    try {
      await api.post(`/menus/${menuId}/options`, { course, name: name.trim(), sort: 0 })
      setName(''); load()
    } catch (e) { alert(e.response?.data?.error || 'Error al agregar') }
    finally { setAdding(false) }
  }
  const toggle = async (o) => { await api.put(`/menus/${menuId}/options/${o.id}`, { ...o, active: o.active ? 0 : 1 }); load() }
  const remove = async (o) => { await api.delete(`/menus/${menuId}/options/${o.id}`); load() }

  // Agrupar por course en el orden definido
  const groups = {}
  opts.forEach(o => { (groups[o.course] = groups[o.course] || []).push(o) })
  const orderedCourses = Object.keys(groups).sort((a, b) => courseRank(a) - courseRank(b))

  return (
    <div className="border-t pt-4 mt-2">
      <h3 className="text-sm font-semibold text-gray-700 mb-1">Desglose por tiempo</h3>
      <p className="text-xs text-gray-400 mb-3">El comensal elegirá una opción por cada tiempo en Pick &amp; Go.</p>

      {/* Alta rápida */}
      <div className="flex gap-2 mb-3">
        <select value={course} onChange={e => setCourse(e.target.value)}
          className="border rounded-lg px-2 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary">
          {COURSES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
        <input value={name} onChange={e => setName(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && add()}
          placeholder="Opción"
          className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
        <button onClick={add} disabled={adding || !name.trim()}
          className="bg-primary text-white px-3 py-2 rounded-lg text-sm font-medium disabled:opacity-40">+</button>
      </div>

      {loading ? (
        <p className="text-xs text-gray-400 py-2">Cargando opciones...</p>
      ) : orderedCourses.length === 0 ? (
        <p className="text-xs text-gray-400 py-2 italic">Sin desglose. El menú se ofrecerá como ítem simple.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {orderedCourses.map(c => (
            <div key={c}>
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-1">{courseLabel(c)}</div>
              <div className="flex flex-col gap-1">
                {groups[c].map(o => (
                  <div key={o.id} className={`flex items-center gap-2 text-sm border rounded-lg px-2.5 py-1.5 ${o.active ? '' : 'opacity-50 bg-gray-50'}`}>
                    <span className="flex-1">{o.name}</span>
                    <button onClick={() => toggle(o)}
                      className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${o.active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                      {o.active ? 'Activa' : 'Oculta'}
                    </button>
                    <button onClick={() => remove(o)} className="text-red-400 hover:text-red-600 text-xs">✕</button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function MenuModal({ menu, date, clientId, onClose, onSave }) {
  useCerrarConEsc(onClose)
  const [form, setForm] = useState(menu || { name: '', description: '', price: '', service_date: date, available: 1 })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  const save = async () => {
    if (!form.name.trim()) return setError('El nombre es requerido')
    if (!form.service_date) return setError('La fecha es requerida')
    setSaving(true); setError('')
    try {
      if (menu?.id) await api.put(`/menus/${menu.id}`, form)
      else await api.post('/menus', { ...form, client_id: clientId })
      onSave()
    } catch (e) { setError(e.response?.data?.error || 'Error al guardar') }
    finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg p-6 max-h-[92vh] overflow-auto">
        <h2 className="text-lg font-bold mb-4">{menu?.id ? 'Editar' : 'Nuevo'} menú del día</h2>
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-600 block mb-1">Fecha *</label>
              <input type="date" value={String(form.service_date).slice(0,10)}
                onChange={e => setForm({ ...form, service_date: e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
            </div>
            <div>
              <label className="text-xs text-gray-600 block mb-1">Precio *</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
                <input type="number" step="0.01" min="0" value={form.price}
                  onChange={e => setForm({ ...form, price: e.target.value })}
                  className="w-full border rounded-lg pl-7 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
              </div>
            </div>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-1">Nombre del platillo *</label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-1">Descripción</label>
            <textarea value={form.description || ''} onChange={e => setForm({ ...form, description: e.target.value })}
              rows={2} className="w-full border rounded-lg px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary"/>
          </div>
          {menu?.id && (
            <div>
              <label className="text-xs text-gray-600 block mb-1">Disponibilidad</label>
              <select value={form.available} onChange={e => setForm({ ...form, available: +e.target.value })}
                className="w-full border rounded-lg px-3 py-2 text-sm">
                <option value={1}>Disponible</option><option value={0}>Agotado</option>
              </select>
            </div>
          )}
          {error && <div className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</div>}
        </div>

        {/* Desglose por tiempo — solo en menús ya guardados (necesita id) */}
        {menu?.id && <OptionsEditor menuId={menu.id} />}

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

export default function Menus() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'

  const { clients } = useClients({ tipo: 'retail', habilitado: isSuperAdmin })
  const [clientId, setClientId] = useState(isSuperAdmin ? '' : session?.client_id || '')
  const [date,     setDate]     = useState(todayStr())
  const [menus,    setMenus]    = useState([])
  const [loading,  setLoading]  = useState(false)
  const [modal,    setModal]    = useState(null)

  const load = async () => {
    if (!clientId) { setMenus([]); return }
    setLoading(true)
    try {
      const { data } = await api.get('/menus', { params: { client_id: clientId, date } })
      setMenus(data)
    } finally { setLoading(false) }
  }
  useEffect(() => { load() }, [clientId, date])

  const toggleAvailable = async (m) => {
    await api.put(`/menus/${m.id}`, { ...m, available: m.available ? 0 : 1 })
    load()
  }
  const remove = async (m) => {
    if (!confirm(`¿Eliminar "${m.name}" del menú?`)) return
    await api.delete(`/menus/${m.id}`)
    load()
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-2xl font-bold text-gray-800">Menús del día</h1>
        {clientId && (
          <button onClick={() => setModal({ menu: null })}
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium">+ Nuevo menú</button>
        )}
      </div>
      <p className="text-sm text-gray-500 mb-5">Platillos del día que verá el consumidor en Pick &amp; Go.</p>

      <div className="flex items-end gap-3 mb-4 flex-wrap">
        {isSuperAdmin && (
          <div className="w-64">
            <label className="text-xs text-gray-600 block mb-1">Unidad retail</label>
            <ClientSearchSelect clients={clients} value={clientId}
              onChange={c => setClientId(c ? String(c.id) : '')} placeholder="— Seleccionar tiendita —"/>
          </div>
        )}
        <div>
          <label className="text-xs text-gray-600 block mb-1">Fecha</label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)}
            className="border rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
        </div>
      </div>

      {!clientId ? (
        <div className="text-center py-16 text-gray-400">
          {isSuperAdmin ? 'Selecciona una unidad retail' : 'Sin empresa asignada'}
        </div>
      ) : loading ? (
        <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
      ) : menus.length === 0 ? (
        <div className="bg-white rounded-xl shadow text-center py-12 text-gray-400 text-sm">
          No hay menús para esta fecha. Agrega el primero.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {menus.map(m => (
            <div key={m.id} className={`bg-white rounded-xl shadow p-5 ${m.available ? '' : 'opacity-60'}`}>
              <div className="flex items-start justify-between mb-2">
                <h3 className="font-semibold text-gray-800">{m.name}</h3>
                <button onClick={() => toggleAvailable(m)}
                  className={`px-2 py-0.5 rounded-full text-xs font-medium shrink-0 ${m.available ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                  {m.available ? 'Disponible' : 'Agotado'}
                </button>
              </div>
              {m.description && <p className="text-sm text-gray-500 mb-3">{m.description}</p>}
              <div className="flex items-center justify-between">
                <span className="text-xl font-bold text-primary">{money(m.price)}</span>
                <div className="flex gap-3">
                  <button onClick={() => setModal({ menu: m })} className="text-primary hover:underline text-xs">Editar</button>
                  <button onClick={() => remove(m)} className="text-red-500 hover:underline text-xs">Eliminar</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal && (
        <MenuModal menu={modal.menu} date={date} clientId={clientId}
          onClose={() => setModal(null)} onSave={() => { setModal(null); load() }}/>
      )}
    </div>
  )
}
