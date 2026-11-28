import { useState, useEffect, useRef } from 'react'
import api from '../api'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { useAuth } from '../context/AuthContext'
import { esKiosco, esNominal, esDelOperador, tieneEmpresasAsignadas } from '../context/permissions'
import { filtrarUsuarios, hayFiltro } from '../utils/usuarios'
import useCerrarConEsc from '../hooks/useCerrarConEsc'
import { siguienteActivo, acotarActivo } from '../utils/navegacionLista'

const ROLE_LABELS = {
  super_admin: 'Super Admin',
  super_consulta: 'Super Consulta',
  admin_empresa: 'Admin Empresa',
  scanner: 'Scanner',
  cocina: 'Cocina',
  comandas: 'Comandas',
  adc: 'ADC',
}
const ROLE_COLORS = {
  super_admin: 'bg-purple-100 text-purple-700',
  super_consulta: 'bg-indigo-100 text-indigo-700',
  admin_empresa: 'bg-blue-100 text-blue-700',
  scanner: 'bg-green-100 text-green-700',
  cocina: 'bg-teal-100 text-teal-700',
  comandas: 'bg-amber-100 text-amber-700',
  adc: 'bg-orange-100 text-orange-700',
}
// Roles que requieren UNA empresa asignada. Los de empresas asignadas
// (super_consulta) llevan una LISTA y la eligen con SelectorEmpresas.
const NEEDS_CLIENT = ['admin_empresa', 'scanner', 'cocina', 'comandas', 'adc']

/* Varias empresas: un BUSCADOR y, debajo, las ya elegidas. No se muestra la lista de
   empresas: se teclea, salen las coincidencias y al elegir una BAJA a «Empresas
   asignadas»; con su ✕ se quita. ↑↓ recorren, Enter elige y Esc limpia la búsqueda. */
function SelectorEmpresas({ clients, value, onChange }) {
  const [q, setQ] = useState('')
  const [activo, setActivo] = useState(0)          // fila marcada con el teclado
  const entrada = useRef(null)
  const marcadas = new Set((value || []).map(Number))
  const busca = q.trim().toLowerCase()
  /* La lista NO se dibuja hasta que se teclea: se busca, no se hojea. Sale solo lo que aún
     NO está elegido y coincide con lo escrito. */
  const resultados = busca
    ? clients.filter(c => !marcadas.has(c.id) && c.name.toLowerCase().includes(busca))
    : []
  const asignadas = clients.filter(c => marcadas.has(c.id))
  const quitar = (id) => onChange([...marcadas].filter(x => x !== id))
  const agregar = (id) => {
    onChange([...marcadas, id])
    setQ(''); setActivo(0)
    entrada.current?.focus()                       // para buscar la siguiente sin volver a hacer clic
  }
  const fila = acotarActivo(activo, resultados.length)

  const teclas = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActivo(siguienteActivo(fila, e.key, resultados.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()                           // no debe enviar el formulario del modal
      if (resultados[fila]) agregar(resultados[fila].id)
    } else if (e.key === 'Escape' && q) {
      e.preventDefault()                           // limpia la búsqueda sin cerrar el modal
      setQ(''); setActivo(0)
    }
  }
  return (
    <div>
      <input ref={entrada} value={q} onChange={e => { setQ(e.target.value); setActivo(0) }} onKeyDown={teclas}
        placeholder="Buscar empresa para asignar..." autoComplete="off"
        className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
      {busca && (
        <div className="border rounded mt-1 max-h-40 overflow-auto shadow-sm" role="listbox" aria-label="Resultados">
          {resultados.length === 0 && (
            <div className="px-2 py-2 text-xs text-gray-400">
              {clients.some(c => c.name.toLowerCase().includes(busca)) ? 'Esa empresa ya está asignada' : 'Sin coincidencias'}
            </div>
          )}
          {resultados.map((c, i) => (
            <button type="button" key={c.id} role="option" aria-selected={i === fila}
              onClick={() => agregar(c.id)} onMouseEnter={() => setActivo(i)}
              className={`w-full text-left px-2 py-1 text-sm truncate ${i === fila ? 'bg-primary-50' : 'hover:bg-primary-50'}`}>
              {c.name}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between mt-3">
        <span className="text-xs font-medium text-gray-600">Empresas asignadas ({asignadas.length})</span>
        {asignadas.length > 0 && (
          <button type="button" onClick={() => onChange([])} className="text-xs text-primary hover:underline">Quitar todas</button>
        )}
      </div>
      <div className="border rounded mt-1 max-h-32 overflow-auto bg-gray-50">
        {asignadas.length === 0 && <div className="px-2 py-2 text-xs text-gray-400">Ninguna todavía: elige de la lista de arriba</div>}
        {asignadas.map(c => (
          <div key={c.id} className="flex items-center justify-between gap-2 px-2 py-1 text-sm">
            <span className="truncate">{c.name}</span>
            <button type="button" onClick={() => quitar(c.id)} aria-label={`Quitar ${c.name}`}
              className="text-gray-400 hover:text-red-600 shrink-0">✕</button>
          </div>
        ))}
      </div>
    </div>
  )
}

// Umbral para marcar una contraseña como vieja. No se fuerza el cambio: una
// caducidad dura dejaría un kiosco fuera a media hora de servicio.
const PASSWORD_VIEJA_DIAS = 180

const diasDesde = (f) => f ? (Date.now() - new Date(f).getTime()) / 86400000 : Infinity
const edadPassword   = u => diasDesde(u.password_changed_at)
const sinEntrarHace  = u => diasDesde(u.last_login_at)
const bloqueada      = u => u.locked_until && new Date(u.locked_until) > new Date()

// "hace 3 días" / "hoy" / el texto de respaldo si nunca pasó
const fmtDesde = (f, vacio = 'nunca') => {
  if (!f) return vacio
  const d = Math.floor(diasDesde(f))
  if (d === 0) return 'hoy'
  if (d === 1) return 'ayer'
  if (d < 30)  return `hace ${d} días`
  if (d < 365) return `hace ${Math.floor(d / 30)} meses`
  return `hace ${Math.floor(d / 365)} años`
}

function UserModal({ user, clients, onClose, onSave }) {
  useCerrarConEsc(onClose)
  const [form, setForm] = useState(user || { username: '', password: '', role: 'admin_empresa', client_id: '', active: 1, full_name: '', email: '' })
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)   // guarda de reentrada (atrapa el doble-clic síncrono)

  const kiosco = esKiosco(form.role)

  const save = async () => {
    if (!form.username || (!user?.id && !form.password)) return alert('Usuario y contraseña requeridos')
    if (esNominal(form.role) && !String(form.full_name || '').trim())
      return alert('El nombre de la persona es requerido: es lo que permite atribuir una acción a alguien.')
    if (tieneEmpresasAsignadas(form.role) && !(form.client_ids || []).length)
      return alert('Asigna al menos una empresa a este usuario.')
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      if (user?.id) await api.put(`/users/${user.id}`, form)
      else await api.post('/users', form)
      onSave()
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { busy.current = false; setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      {/* Alto acotado a la pantalla: título y botones quedan fijos y el formulario
          se desplaza por dentro, para que Guardar siempre sea alcanzable. */}
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6 max-h-full flex flex-col">
        <h2 className="text-lg font-bold mb-4 shrink-0">{user?.id ? 'Editar' : 'Nuevo'} Usuario</h2>
        <div className="flex flex-col gap-3 flex-1 min-h-0 overflow-y-auto pr-1">
          <div>
            <label className="text-xs text-gray-600">Usuario</label>
            <input value={form.username} onChange={e=>setForm({...form,username:e.target.value})} autoComplete="off"
              className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
          </div>
          <div>
            <label className="text-xs text-gray-600">{user?.id ? 'Nueva contraseña (vacío = no cambiar)' : 'Contraseña *'}</label>
            <input type="password" autoComplete="new-password" value={form.password||''} onChange={e=>setForm({...form,password:e.target.value})}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
          </div>
          <div>
            <label className="text-xs text-gray-600">Rol</label>
            <select value={form.role} onChange={e=>setForm({...form,role:e.target.value})}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5">
              <option value="super_admin">Super Admin</option>
              <option value="super_consulta">Super Consulta (varias empresas, solo lectura)</option>
              <option value="admin_empresa">Admin Empresa</option>
              <option value="scanner">Scanner (comedor)</option>
              <option value="cocina">Cocina (hospital)</option>
              <option value="comandas">Comandas (hospital)</option>
              <option value="adc">ADC (cobro + reportes)</option>
            </select>
          </div>
          {/* Un KIOSCO es una terminal compartida, no una persona: no lleva
              nombre ni correo. Ver `_tipos_de_cuenta` en permissions.json. */}
          {kiosco ? (
            <p className="text-xs text-gray-500 bg-gray-50 border rounded px-2 py-1.5">
              Terminal compartida: no lleva nombre ni correo. Las acciones de esta
              cuenta no se atribuyen a una persona.
            </p>
          ) : (
            <>
              <div>
                <label className="text-xs text-gray-600">Nombre de la persona *</label>
                <input value={form.full_name || ''} onChange={e=>setForm({...form,full_name:e.target.value})}
                  className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
              </div>
              <div>
                <label className="text-xs text-gray-600">
                  Correo {esDelOperador(form.role) ? '(institucional)' : '(opcional)'}
                </label>
                <input type="email" value={form.email || ''} onChange={e=>setForm({...form,email:e.target.value})}
                  className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
              </div>
            </>
          )}
          {NEEDS_CLIENT.includes(form.role) && (
            <div>
              <label className="text-xs text-gray-600">Empresa</label>
              <ClientSearchSelect
                clients={clients}
                value={form.client_id}
                onChange={c => setForm({ ...form, client_id: String(c.id) })}
              />
            </div>
          )}
          {tieneEmpresasAsignadas(form.role) && (
            <div>
              <label className="text-xs text-gray-600">Empresas que puede consultar *</label>
              <SelectorEmpresas clients={clients} value={form.client_ids}
                onChange={ids => setForm({ ...form, client_ids: ids })} />
            </div>
          )}
          <div>
            <label className="text-xs text-gray-600">Estado</label>
            <select value={form.active} onChange={e=>setForm({...form,active:+e.target.value})}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5">
              <option value={1}>Activo</option><option value={0}>Inactivo</option>
            </select>
          </div>
        </div>
        <div className="flex gap-2 justify-end mt-5 shrink-0">
          <button onClick={onClose} className="px-4 py-2 rounded border text-sm">Cancelar</button>
          <button onClick={save} disabled={saving} className="px-4 py-2 rounded bg-primary text-white text-sm disabled:opacity-50">{saving ? 'Guardando...' : 'Guardar'}</button>
        </div>
      </div>
    </div>
  )
}

export default function Usuarios() {
  const { session } = useAuth()
  const [users, setUsers] = useState([])
  const [clients, setClients] = useState([])
  const [modal, setModal] = useState(null)
  const [empresa, setEmpresa] = useState('')   // '' = todas las empresas
  const [texto, setTexto] = useState('')       // búsqueda por usuario o nombre

  /* La invariante es "no quedarse sin admin", no "conservar la cuenta llamada
     super_admin": esa genérica se retira en cuanto existe una nominal. */
  const admins = users.filter(u => u.role === 'super_admin' && u.active)
  const esUltimoAdmin = (u) => admins.length === 1 && admins[0].id === u.id

  // El candado de "último admin" se calcula sobre TODOS los usuarios, no sobre
  // los filtrados: filtrar una empresa no debe cambiar quién puede borrarse.
  const visibles = filtrarUsuarios(users, { empresa, texto })
  const filtrando = hayFiltro({ empresa, texto })

  const load = async () => {
    const [u, c] = await Promise.all([api.get('/users'), api.get('/clients')])
    setUsers(u.data)
    setClients(c.data)                // GET /clients ya trae solo las activas
  }
  useEffect(() => { load() }, [])

  const cerrarSesiones = async (u) => {
    if (!confirm(`¿Cerrar las sesiones abiertas de "${u.username}"?\n\nTendrá que volver a iniciar sesión. Su contraseña no cambia.`)) return
    try {
      await api.post(`/users/${u.id}/logout`)
      alert(`Sesiones de "${u.username}" cerradas.`)
      load()
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudieron cerrar las sesiones')
    }
  }

  // Salida para quien perdió el teléfono Y sus códigos de respaldo.
  const reiniciarMfa = async (u) => {
    if (!confirm(`¿Reiniciar la verificación en dos pasos de "${u.username}"?\n\nPodrá entrar solo con su contraseña hasta que vuelva a activarla. Queda registrado en la bitácora.`)) return
    try {
      await api.post(`/users/${u.id}/mfa/reset`)
      alert(`Verificación en dos pasos reiniciada para "${u.username}".`)
      load()
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudo reiniciar')
    }
  }

  const del = async (u) => {
    if (!confirm(`¿Eliminar al usuario "${u.username}" de forma permanente?\n\nEsto NO se puede deshacer. Si solo quieres bloquear su acceso, mejor desactívalo (Editar → Estado: Inactivo).`)) return
    try {
      await api.delete(`/users/${u.id}`)
      load()
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudo eliminar el usuario')
    }
  }

  return (
    /* La altura es el viewport menos la barra superior (3.5rem) y el relleno de <main> (3rem): así el
       scroll lo tiene la tabla y no la página. Si cambian esas dos medidas en AppLayout, se ajusta aquí. */
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="flex items-center justify-between mb-6 shrink-0">
        <h1 className="text-2xl font-bold text-gray-800">Usuarios del Sistema</h1>
        <button onClick={() => setModal({})} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">+ Nuevo Usuario</button>
      </div>

      <div className="flex items-center gap-3 mb-4 shrink-0">
        <div className="w-72">
          <ClientSearchSelect
            clients={clients}
            value={empresa}
            onChange={c => setEmpresa(c ? String(c.id) : '')}
            placeholder="Filtrar por empresa..."
            allowClear
            clearLabel="Todas las empresas"
          />
        </div>
        <input
          value={texto}
          onChange={e => setTexto(e.target.value)}
          placeholder="Buscar usuario o nombre..."
          autoComplete="off"
          className="w-64 border rounded-lg px-3 py-2 text-sm"
        />
        {filtrando && (
          <span className="text-xs text-gray-500">
            {visibles.length} de {users.length} usuarios
          </span>
        )}
      </div>

      <div className="bg-white rounded-xl shadow flex-1 min-h-0 overflow-auto">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>{['Usuario','Rol','Empresa','Estado','Último acceso','Contraseña',''].map(h=><th key={h} className="sticky top-0 z-10 bg-gray-50 text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtrando && visibles.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-400">
                Ningún usuario coincide con el filtro.
              </td></tr>
            )}
            {visibles.map(u => (
              <tr key={u.id} className="border-b hover:bg-gray-50">
                <td className="px-4 py-3">
                  <div className="font-medium font-mono">{u.username}</div>
                  {/* Las cuentas de antes de ago-2026 no tienen nombre y no se
                      puede inventar: se señala para que se complete al editar. */}
                  {esNominal(u.role) && (
                    u.full_name
                      ? <div className="text-xs text-gray-500">{u.full_name}</div>
                      : <div className="text-xs text-amber-600">⚠ sin nombre asignado</div>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${ROLE_COLORS[u.role]}`}>
                    {ROLE_LABELS[u.role]}
                  </span>
                </td>
                <td className="px-4 py-3 text-gray-500 text-xs">
                  {tieneEmpresasAsignadas(u.role)
                    ? <span title={(u.client_ids || []).map(id => clients.find(c => c.id === id)?.name).filter(Boolean).join('\n')}>
                        {(u.client_ids || []).length} empresa(s)
                      </span>
                    : (u.client_name || '—')}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-col gap-1 items-start">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${u.active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                      {u.active ? 'Activo' : 'Inactivo'}
                    </span>
                    {bloqueada(u) && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-700"
                        title="Se desbloquea sola, o al reponerle la contraseña">
                        🔒 Bloqueada
                      </span>
                    )}
                  </div>
                </td>
                {/* Responde "¿quién ya no entra?" de un vistazo — la forma
                    práctica de encontrar cuentas que deberían estar apagadas. */}
                <td className="px-4 py-3 text-xs">
                  <span className={sinEntrarHace(u) > 90 ? 'text-amber-600 font-medium' : 'text-gray-500'}>
                    {fmtDesde(u.last_login_at)}
                  </span>
                </td>
                <td className="px-4 py-3 text-xs">
                  <span className={edadPassword(u) > PASSWORD_VIEJA_DIAS ? 'text-amber-600 font-medium' : 'text-gray-500'}
                    title={edadPassword(u) > PASSWORD_VIEJA_DIAS ? 'Conviene rotarla, sobre todo si es una cuenta compartida' : ''}>
                    {fmtDesde(u.password_changed_at, 'sin registro')}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3 whitespace-nowrap">
                    <button onClick={() => setModal(u)} className="text-primary hover:underline text-xs">Editar</button>
                    <button onClick={() => cerrarSesiones(u)} className="text-gray-500 hover:underline text-xs"
                      title="Cierra sus sesiones abiertas sin cambiarle la contraseña">
                      Cerrar sesiones
                    </button>
                    {esNominal(u.role) && (
                      <button onClick={() => reiniciarMfa(u)} className="text-gray-500 hover:underline text-xs"
                        title="Para quien perdió el teléfono y sus códigos de respaldo">
                        Reiniciar 2FA
                      </button>
                    )}
                    {/* Se oculta solo en la propia cuenta y en el ÚLTIMO admin
                        activo. El servidor manda; esto evita ofrecer un botón
                        que va a devolver 403. */}
                    {u.id !== session?.id && !esUltimoAdmin(u) && (
                      <button onClick={() => del(u)} className="text-red-600 hover:underline text-xs">Eliminar</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal !== null && (
        <UserModal user={modal?.id ? modal : null} clients={clients}
          onClose={() => setModal(null)} onSave={() => { setModal(null); load() }} />
      )}
    </div>
  )
}
