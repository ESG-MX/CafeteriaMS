import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { useAuth } from '../context/AuthContext'

// Etiquetas legibles de cada acción (deben coincidir con las de server/routes/*)
const ACTION_LABELS = {
  'auth.login':        'Inicio de sesión',
  'auth.logout':       'Cierre de sesión',
  'user.create':       'Usuario creado',
  'user.update':       'Usuario editado',
  'user.activate':     'Usuario reactivado',
  'user.deactivate':   'Usuario desactivado',
  'user.delete':       'Usuario eliminado',
  'employee.create':     'Empleado dado de alta',
  'employee.update':     'Empleado editado',
  'employee.activate':   'Empleado reactivado',
  'employee.deactivate': 'Empleado dado de baja',
  'employee.bulk_upload':'Carga masiva de empleados',
  'client.create':     'Empresa creada',
  'client.update':     'Empresa editada',
  'client.activate':   'Empresa reactivada',
  'client.deactivate': 'Empresa desactivada',
  'client.delete':     'Empresa eliminada',
  'scanmethod.update': 'Método de cobro',
  'schedule.create':   'Horario creado',
  'schedule.update':   'Horario editado',
  'schedule.delete':   'Horario eliminado',
  // Sesión y seguridad
  'auth.password_change':    'Cambió su contraseña',
  'auth.login_failed':       'Intento fallido',
  'auth.lockout':            'Cuenta bloqueada',
  'auth.concurrent_session': 'Sesión desde dos orígenes',
  // No es una alerta: es el registro de cuánto estuvo una terminal sin enlace
  'auth.renew_expirado': 'Terminal recuperó el enlace',
  'auth.switch_client': 'Cambió de empresa',
  'user.force_logout':       'Sesiones cerradas',
  // Segundo factor
  'tray.receipt':            'Charolas recibidas',
  // Aparato de cobro de la unidad (el lector externo)
  'device.set':              'Configuró el lector',
  'device.remove':           'Dio de baja el lector',
  'auth.mfa_enable':         'Activó segundo factor',
  'auth.mfa_disable':        'Desactivó segundo factor',
  'auth.mfa_codes':          'Repuso códigos de respaldo',
  'auth.mfa_recovery':       'Entró con código de respaldo',
  'user.mfa_reset':          'Segundo factor reiniciado',
  // Censo de pacientes
  'patient.create':      'Paciente dado de alta',
  'patient.update':      'Paciente editado',
  'patient.discharge':   'Paciente dado de baja',
  'patient.readmit':     'Paciente reingresado',
  'patient.bulk_upload': 'Carga masiva de censo',
  // Comandas (configuración y facturación)
  'comanda.windows_update': 'Ventanas de servicio',
  'comanda.service_set':    'Facturación de comanda',
  // Datos que SALEN del sistema
  'patient.export':   'Descargó el censo',
  'report.download':  'Descargó un reporte',
}

// Color por TIPO de operación: entrada/salida, alta, edición, activación,
// baja y eliminación tienen cada uno el suyo, para identificarlos de un
// vistazo; la etiqueta de texto dice sobre qué entidad aplica.
// Se escriben las clases COMPLETAS (nada de `bg-${x}-100`) o Tailwind las purga.
const ACTION_STYLE = {
  // ── Rutina: tonos apagados para que NO compitan (son los más frecuentes) ──
  'auth.login':          'bg-sky-100 text-sky-700',        // entrada (único azul)
  'auth.logout':         'bg-slate-300 text-slate-800',    // salida (gris)

  // ── Cambios normales: color claro, legible, sin gritar ──
  'user.create':         'bg-green-100 text-green-700',
  'user.update':         'bg-amber-100 text-amber-800',
  'user.activate':       'bg-emerald-100 text-emerald-700',
  'user.deactivate':     'bg-orange-200 text-orange-800',
  'employee.create':     'bg-green-100 text-green-700',
  'employee.update':     'bg-amber-100 text-amber-800',
  'employee.activate':   'bg-emerald-100 text-emerald-700',
  'employee.deactivate': 'bg-orange-200 text-orange-800',
  'client.create':       'bg-green-100 text-green-700',
  'client.update':       'bg-amber-100 text-amber-800',
  'client.activate':     'bg-emerald-100 text-emerald-700',
  'client.deactivate':   'bg-orange-200 text-orange-800',
  'scanmethod.update':   'bg-purple-100 text-purple-700',  // configuración
  'schedule.create':     'bg-teal-100 text-teal-700',      // horarios (ya no índigo)
  'schedule.update':     'bg-teal-100 text-teal-700',

  'patient.create':       'bg-green-100 text-green-700',
  'patient.update':       'bg-amber-100 text-amber-800',
  'patient.readmit':      'bg-emerald-100 text-emerald-700',
  'patient.discharge':    'bg-orange-200 text-orange-800',
  'comanda.windows_update': 'bg-purple-100 text-purple-700', // configuración
  'comanda.service_set':    'bg-teal-100 text-teal-700',
  'auth.password_change':   'bg-amber-100 text-amber-800',
  'user.force_logout':      'bg-orange-200 text-orange-800',
  // Comprobante de entrega: se consulta, no es una alerta.
  'tray.receipt':           'bg-sky-100 text-sky-700',
  'device.set':             'bg-violet-100 text-violet-700',
  'device.remove':          'bg-orange-200 text-orange-800',
  'auth.mfa_enable':        'bg-emerald-100 text-emerald-700',
  'auth.mfa_disable':       'bg-orange-200 text-orange-800',
  'auth.mfa_codes':         'bg-amber-100 text-amber-800',

  // ── ALTO IMPACTO: fondo sólido. Solo estos, para que de verdad resalten ──
  /* Los dos de MFA son señal fuerte: entrar con código de respaldo significa
     que alguien perdió su segundo factor, y el reinicio lo hizo un admin.
     Si aparecen sin que nadie lo haya pedido, hay algo que revisar. */
  'auth.mfa_recovery':    'bg-red-600 text-white',
  'user.mfa_reset':       'bg-red-600 text-white',
  'user.delete':          'bg-red-600 text-white',
  'client.delete':        'bg-red-600 text-white',
  'schedule.delete':      'bg-red-600 text-white',
  'employee.bulk_upload': 'bg-violet-600 text-white',      // cambio masivo
  'patient.bulk_upload':  'bg-violet-600 text-white',
  // Señales de seguridad y datos que SALEN: lo que uno busca al auditar.
  /* Ámbar y no rojo: un intento fallido suelto es un tecleo malo. Lo que hay
     que ver es el PATRÓN (muchos seguidos, o muchos usuarios distintos), y en
     rojo sería ruido diario que acabaría por no leerse. */
  'auth.login_failed':       'bg-amber-100 text-amber-800',
  'auth.lockout':            'bg-rose-600 text-white',
  'auth.concurrent_session': 'bg-rose-600 text-white',
  'auth.renew_expirado': 'bg-slate-200 text-slate-700',
  'auth.switch_client': 'bg-slate-200 text-slate-700',
  'patient.export':          'bg-indigo-600 text-white',
  'report.download':         'bg-indigo-600 text-white',
}

// Fallback por si se agrega una acción nueva y aún no tiene estilo propio
const actionColor = (a = '') =>
  ACTION_STYLE[a]
  || (a.endsWith('.delete')    ? 'bg-red-600 text-white'
    : a.includes('deactivate') ? 'bg-orange-200 text-orange-800'
    : a.endsWith('.create')    ? 'bg-green-100 text-green-700'
    : a.endsWith('.update')    ? 'bg-amber-100 text-amber-800'
    : 'bg-gray-100 text-gray-600')

export default function Bitacora() {
  const { session } = useAuth()
  const isAdmin = session?.role === 'super_admin'
  const emp = useEmpresaDePantalla()   // elegir empresa ≠ ser administrador

  const [data, setData]       = useState({ rows: [], total: 0, page: 1, pages: 1 })
  // Filtro por empresa: super_admin (todas, y puede dejar «Todas») y las cuentas de empresas asignadas (las suyas)
  const { clients } = useClients({ habilitado: emp.puedeElegir })
  const [filters, setFilters] = useState({ from: '', to: '', action: '', actor: '', client_id: emp.esConsulta ? emp.elegida : '' })
  const [page, setPage]       = useState(1)
  const [loading, setLoading] = useState(false)

  const setF = (k, v) => setFilters(f => ({ ...f, [k]: v }))

  const load = async (p) => {
    setLoading(true)
    try {
      const params = { page: p }
      for (const k of ['from', 'to', 'action', 'actor']) if (filters[k]) params[k] = filters[k]
      if (emp.puedeElegir && filters.client_id) params.client_id = filters.client_id
      const res = await api.get('/audit', { params })
      setData(res.data)
    } catch {
      setData({ rows: [], total: 0, page: 1, pages: 1 })
    } finally { setLoading(false) }
  }

  useEffect(() => { load(page) }, [page])

  const buscar = () => { if (page === 1) load(1); else setPage(1) }

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-800 mb-6">Bitácora</h1>

      {/* Filtros */}
      <div className="bg-white rounded-xl shadow p-4 mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs text-gray-600 block">Desde</label>
          <input type="date" value={filters.from} onChange={e => setF('from', e.target.value)}
            className="border rounded px-2 py-1 text-sm mt-0.5" />
        </div>
        <div>
          <label className="text-xs text-gray-600 block">Hasta</label>
          <input type="date" value={filters.to} onChange={e => setF('to', e.target.value)}
            className="border rounded px-2 py-1 text-sm mt-0.5" />
        </div>
        <div>
          <label className="text-xs text-gray-600 block">Acción</label>
          <select value={filters.action} onChange={e => setF('action', e.target.value)}
            className="border rounded px-2 py-1 text-sm mt-0.5">
            <option value="">Todas</option>
            {Object.entries(ACTION_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs text-gray-600 block">Usuario</label>
          <input value={filters.actor} onChange={e => setF('actor', e.target.value)}
            placeholder="Buscar por usuario..." className="border rounded px-2 py-1 text-sm mt-0.5" />
        </div>
        {emp.puedeElegir && (
          <div>
            <label className="text-xs text-gray-600 block">Empresa</label>
            <select value={filters.client_id}
              onChange={e => emp.cambiar(clients.find(c => String(c.id) === e.target.value) || null,
                                          () => setF('client_id', e.target.value))}
              className="border rounded px-2 py-1 text-sm mt-0.5">
              {isAdmin && <option value="">Todas</option>}
              {clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        )}
        <button onClick={buscar} className="bg-primary text-white px-4 py-2 rounded text-sm">Buscar</button>
      </div>

      {/* Tabla */}
      <div className="bg-white rounded-xl shadow overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>{['Fecha / Hora', 'Usuario', 'Acción', 'Empresa', 'Detalle'].map(h =>
              <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.rows.map(r => (
              <tr key={r.id} className="border-b hover:bg-gray-50">
                <td className="px-4 py-2 text-xs text-gray-500 whitespace-nowrap">{new Date(r.created_at).toLocaleString('es-MX')}</td>
                <td className="px-4 py-2 text-xs font-mono">{r.actor_username || '—'}</td>
                <td className="px-4 py-2">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${actionColor(r.action)}`}>
                    {ACTION_LABELS[r.action] || r.action}
                  </span>
                </td>
                <td className="px-4 py-2 text-xs text-gray-500">{r.client_name || '—'}</td>
                <td className="px-4 py-2 text-xs text-gray-700">{r.summary || '—'}</td>
              </tr>
            ))}
            {data.rows.length === 0 && (
              <tr><td colSpan={5} className="text-center text-gray-400 py-8 text-sm">
                {loading ? 'Cargando...' : 'Sin registros'}
              </td></tr>
            )}
          </tbody>
        </table>

        {/* Paginación */}
        <div className="flex items-center justify-between px-4 py-3 border-t text-xs text-gray-500">
          <span>{data.total} registro(s) · página {data.page} de {data.pages}</span>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage(p => p - 1)}
              className="px-3 py-1 rounded border disabled:opacity-40 hover:bg-gray-50">Anterior</button>
            <button disabled={page >= data.pages} onClick={() => setPage(p => p + 1)}
              className="px-3 py-1 rounded border disabled:opacity-40 hover:bg-gray-50">Siguiente</button>
          </div>
        </div>
      </div>
    </div>
  )
}
