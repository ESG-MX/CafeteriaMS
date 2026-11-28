import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { useAuth } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'

export default function Dietas() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const emp = useEmpresaDePantalla()

  const [diets, setDiets]   = useState([])
  const [loading, setLoad]  = useState(true)
  const [newName, setNew]   = useState('')
  const [adding, setAdding] = useState(false)
  const [editId, setEditId] = useState(null)
  const [editName, setEditName] = useState('')
  // Ámbito: '' = catálogo global, o un client_id (dietas propias de esa unidad).
  const [scope, setScope]   = useState(emp.inicial)
  /* super_admin: global o una unidad HOSPITAL. Una cuenta de empresas asignadas no tiene «global»
     (sería «todas») y puede estar parada en una unidad que no es hospital: se le ofrecen todas
     las suyas, para que el selector siempre contenga la empresa en curso. */
  const { clients: hospitals } = useClients({
    tipo: emp.esConsulta ? undefined : 'hospital', habilitado: emp.puedeElegir,
  })

  const load = async () => {
    setLoad(true)
    try {
      const params = { all: 1, ...(scope ? { client_id: scope } : {}) }
      const { data } = await api.get('/diets', { params })
      setDiets(data)
    } finally { setLoad(false) }
  }
  useEffect(() => { load() }, [scope])

  const add = async (e) => {
    e.preventDefault()
    if (!newName.trim()) return
    setAdding(true)
    try {
      await api.post('/diets', { name: newName.trim(), ...(scope ? { client_id: Number(scope) } : {}) })
      setNew('')
      load()
    } catch (e) { alert(e.response?.data?.error || 'Error al agregar') }
    finally { setAdding(false) }
  }

  const saveEdit = async (d) => {
    if (!editName.trim()) return
    try {
      await api.put(`/diets/${d.id}`, { name: editName.trim(), active: d.active })
      setEditId(null)
      load()
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
  }

  const toggleActive = async (d) => {
    await api.put(`/diets/${d.id}`, { name: d.name, active: d.active ? 0 : 1 })
    load()
  }

  const remove = async (d) => {
    if (!confirm(`¿Eliminar la dieta "${d.name}"?`)) return
    await api.delete(`/diets/${d.id}`)
    load()
  }

  return (
    /* Altura = viewport − barra superior (3.5rem) − relleno de <main> (3rem): el scroll lo tiene la tabla, no la
       página. Si cambian esas medidas en AppLayout, se ajusta aquí (igual que Usuarios e Historial). */
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="flex items-center justify-between mb-1 shrink-0">
        <h1 className="text-2xl font-bold text-gray-800">Dietas</h1>
        <span className="text-xs text-gray-400">{diets.filter(d => d.active).length} activas</span>
      </div>
      <p className="text-sm text-gray-500 mb-4 shrink-0">
        {scope ? 'Dietas propias de esta unidad.' : 'Catálogo global (lo usan las unidades que no tienen dietas propias).'}
      </p>

      {/* Selector de ámbito: super_admin → global o una unidad hospital; empresas asignadas → una de las suyas — con buscador */}
      {emp.puedeElegir && (
        <div className="mb-4 max-w-sm shrink-0">
          <label className="text-xs text-gray-600 block mb-1">{emp.esConsulta ? 'Empresa' : 'Ámbito'}</label>
          <ClientSearchSelect
            clients={hospitals}
            value={scope}
            onChange={c => emp.cambiar(c, x => setScope(x ? String(x.id) : ''))}
            placeholder={emp.esConsulta ? 'Buscar empresa…' : '🌐 Catálogo global · o busca una unidad…'}
            allowClear={isSuperAdmin}
            clearLabel="🌐 Catálogo global"
          />
        </div>
      )}

      {/* Alta rápida */}
      {!emp.soloLectura && <form onSubmit={add} className="flex gap-2 mb-5 shrink-0">
        <input value={newName} onChange={e => setNew(e.target.value)}
          placeholder="Nombre de la dieta nueva..."
          className="flex-1 border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
        <button type="submit" disabled={adding || !newName.trim()}
          className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40">
          {adding ? 'Agregando...' : '+ Agregar'}
        </button>
      </form>}

      <div className="bg-white rounded-xl shadow flex-1 min-h-0 overflow-auto">
        {loading ? (
          <div className="text-center py-10 text-gray-400 text-sm">Cargando...</div>
        ) : diets.length === 0 ? (
          <div className="text-center py-10 text-gray-400 text-sm">No hay dietas registradas</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b">
              <tr>
                <th className="sticky top-0 z-10 bg-gray-50 text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">Dieta</th>
                <th className="sticky top-0 z-10 bg-gray-50 text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase w-24">Estado</th>
                <th className="sticky top-0 z-10 bg-gray-50 px-4 py-3 w-32"></th>
              </tr>
            </thead>
            <tbody>
              {diets.map(d => (
                <tr key={d.id} className={`border-b hover:bg-gray-50 ${!d.active ? 'opacity-50' : ''}`}>
                  <td className="px-4 py-2.5">
                    {editId === d.id ? (
                      <input value={editName} onChange={e => setEditName(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && saveEdit(d)}
                        autoFocus
                        className="w-full border rounded px-2 py-1 text-sm focus:outline-none focus:ring-1 focus:ring-primary"/>
                    ) : (
                      <span className="font-medium text-gray-800">{d.name}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5">
                    <button onClick={() => toggleActive(d)} disabled={emp.soloLectura}
                      className={`px-2 py-0.5 rounded-full text-xs font-medium ${d.active ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                      {d.active ? 'Activa' : 'Inactiva'}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {editId === d.id ? (
                      <div className="flex gap-2 justify-end">
                        <button onClick={() => saveEdit(d)} className="text-green-600 text-xs hover:underline">Guardar</button>
                        <button onClick={() => setEditId(null)} className="text-gray-400 text-xs hover:underline">Cancelar</button>
                      </div>
                    ) : !emp.soloLectura && (
                      <div className="flex gap-3 justify-end">
                        <button onClick={() => { setEditId(d.id); setEditName(d.name) }} className="text-primary text-xs hover:underline">Editar</button>
                        <button onClick={() => remove(d)} className="text-red-500 text-xs hover:underline">Eliminar</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
