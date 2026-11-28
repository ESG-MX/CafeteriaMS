// Empleados. Los paneles viven en pages/empleados/ — antes eran 906 líneas
// en un archivo. Ver CLAUDE.md → Acceso a servicios por empleado.
import { useState, useEffect, useRef } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { urlDeEmpresas } from '../utils/clientes'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { descargarArchivo } from '../utils/descargas'
import EmpModal from './empleados/ModalEmpleado'
import BulkServicesPanel from './empleados/PanelServicios'
import { coincide } from '../utils/texto'
import { tarjetasReasignadas } from '../utils/empleados'
import { leerPref, guardarPref } from '../utils/preferencias'

export default function Empleados() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const emp = useEmpresaDePantalla()   // elegir empresa ≠ ser administrador
  /* 🚨 El gestor del CLIENTE no ve ex-empleados. Administra su plantilla
     vigente; el histórico es del operador, que es quien factura y audita.
     Nutrición leyó las dos filas de una tarjeta reasignada como un duplicado y
     pidió BORRAR la inactiva — que es la que sostiene sus consumos facturados.
     No pierden nada operativo: dar de alta un número repetido sigue detectando
     al inactivo y ofreciendo reactivarlo.
     ⚠️ Es decisión del operador sobre qué se muestra, NO preferencia por unidad: se
     vuelve bandera en `clients` el día que un cliente pida lo contrario. */
  const veHistorial = session?.role !== 'admin_empresa'

  const [employees,    setEmployees]    = useState([])
  const [clients,      setClients]      = useState([])
  // super_admin arranca en «todas» (''); una cuenta de empresas asignadas, en la que eligió
  const [filterClient, setFilterClient] = useState(emp.esConsulta ? emp.elegida : '')
  const [modal,        setModal]        = useState(null)
  const [bulkClient,   setBulkClient]   = useState(emp.esConsulta ? emp.elegida : isSuperAdmin ? '' : session?.client_id || '')
  const [bulkResult,   setBulkResult]   = useState(null)
  const [bulkError,    setBulkError]    = useState(null)
  const [bulkLoading,  setBulkLoading]  = useState(false)
  const [bulkMode,     setBulkMode]     = useState('upsert')
  const [showInactive, setShowInactive] = useState(false)
  const [empQ,         setEmpQ]         = useState('')
  // Densidad de las tablas de esta pantalla. Preferencia del operador: se
  // recuerda en ESTA maquina (una laptop y una terminal no ven lo mismo).
  const [compacto,     setCompacto]     = useState(() => leerPref('empleadosCompacto', false))
  // Carga masiva plegable, igual que Gestión masiva de servicios; se recuerda en esta máquina.
  const [cargaAbierta, setCargaAbierta] = useState(() => leerPref('cargaEmpleadosAbierta', false))
  const fileRef = useRef()

  const load = async (cid = filterClient) => {
    const [e, c] = await Promise.all([
      api.get('/employees', { params: cid ? { client_id: cid } : {} }),
      api.get(urlDeEmpresas(session?.role)),   // las que se OFRECEN: todas, o solo las asignadas
    ])
    setEmployees(e.data)
    setClients(c.data)                // ya trae solo las activas
  }

  useEffect(() => {
    setEmployees([])   // limpia la lista anterior mientras carga la nueva
    load(filterClient)
  }, [filterClient])

  // Activar/desactivar empleado (borrado suave — conserva su historial)
  const setEmpActive = async (e, active) => {
    if (active === 0 && !window.confirm(`¿Desactivar a ${e.name || e.employee_number}? Conserva su historial; deja de aparecer en scanner y listas. Es reversible.`)) return
    await api.put(`/employees/${e.id}`, { ...e, active })
    load()
  }

  const openEdit = async (emp) => {
    const [empRes, clientRes] = await Promise.all([
      api.get(`/employees/${emp.id}`),
      api.get(`/clients/${emp.client_id}`),
    ])
    const companyServices = (clientRes.data.services || [])
      .filter(s => s.service_active !== 0)
      .map(s => ({ id: s.service_type_id, name: s.service_name }))
    setModal({ ...empRes.data, companyServices })
  }

  const downloadTemplate = async () => {
    try {
      await descargarArchivo('/employees/template', 'plantilla_empleados.xlsx')
    } catch (e) { alert(e.message) }
  }

  const bulkUpload = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    if (!bulkClient) { setBulkError('Selecciona una empresa antes de subir'); return }
    setBulkLoading(true)
    setBulkResult(null)
    setBulkError(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('client_id', bulkClient)
      fd.append('mode', bulkMode)
      const res = await api.post('/employees/bulk-upload', fd)
      setBulkResult(res.data)
      load()
    } catch (err) {
      setBulkError(err.response?.data?.error || 'Error al procesar el archivo')
    } finally {
      setBulkLoading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="shrink-0">
      <div className="flex items-center justify-between mb-4">
        <h1 className="text-2xl font-bold text-gray-800">Empleados</h1>
        {!emp.soloLectura && (
          <button onClick={() => setModal({})} className="bg-primary text-white px-4 py-2 rounded-lg text-sm">
            + Nuevo Empleado
          </button>
        )}
      </div>

      {/* Filtro empresa */}
      {emp.puedeElegir && (
        <div className="bg-white rounded-xl shadow p-4 mb-4 max-w-xs">
          <label className="text-xs text-gray-600 block mb-1">{emp.esConsulta ? 'Empresa' : 'Filtrar por empresa'}</label>
          <ClientSearchSelect
            clients={clients}
            value={filterClient}
            onChange={c => emp.cambiar(c, x => setFilterClient(x ? String(x.id) : ''))}
            placeholder={emp.esConsulta ? 'Buscar empresa…' : 'Todos'}
            allowClear={isSuperAdmin}
          />
        </div>
      )}

      {/* Carga masiva y gestión masiva de servicios: escriben, así que un rol de solo consulta no las ve */}
      {!emp.soloLectura && (<>
      {/* Carga masiva empleados */}
      <div className="bg-white rounded-xl shadow p-5 mb-4">
        <button type="button" onClick={() => setCargaAbierta(v => guardarPref('cargaEmpleadosAbierta', !v))}
          className={`flex items-start gap-2 text-left hover:opacity-80 transition-opacity ${cargaAbierta ? 'mb-3' : ''}`}>
          <span className={`text-gray-400 mt-0.5 transition-transform ${cargaAbierta ? 'rotate-90' : ''}`}>▶</span>
          <span>
            <h2 className="text-sm font-semibold text-gray-700">📋 Carga masiva de empleados</h2>
            {!cargaAbierta && (
              <p className="text-xs text-gray-400 mt-0.5">Plegada. Ábrela para descargar la plantilla y subir empleados.</p>
            )}
          </span>
        </button>
        <div className={cargaAbierta ? '' : 'hidden'}>
        <div className="flex flex-wrap gap-3 items-end">
          {isSuperAdmin ? (
            <div className="w-56">
              <label className="text-xs text-gray-500 block mb-1">Empresa</label>
              <ClientSearchSelect
                clients={clients}
                value={bulkClient}
                onChange={c => setBulkClient(String(c.id))}
                placeholder="— Seleccionar empresa —"
              />
            </div>
          ) : (
            <div>
              <label className="text-xs text-gray-500 block mb-1">Empresa</label>
              <input value={emp.nombre || ''} readOnly
                className="border rounded px-2 py-1.5 text-sm bg-gray-50 text-gray-500 cursor-not-allowed w-40"/>
            </div>
          )}
          <div className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Paso 1</span>
            <button onClick={downloadTemplate}
              className="flex items-center gap-2 bg-navy-900 hover:opacity-90 text-white px-4 py-2 rounded-lg text-sm font-medium">
              ⬇️ Descargar Plantilla
            </button>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">Paso 2 — Llena y sube</span>
            <label className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium cursor-pointer transition-colors
              ${bulkLoading ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-primary text-white hover:opacity-90'}`}>
              {bulkLoading ? '⏳ Procesando...' : '📤 Subir Archivo (.xlsx)'}
              <input type="file" accept=".xlsx" ref={fileRef}
                onChange={bulkUpload} className="hidden" disabled={bulkLoading}/>
            </label>
          </div>
        </div>

        {/* Modo de carga */}
        <div className="mt-4 flex flex-col gap-2">
          <span className="text-xs font-medium text-gray-600">Modo de carga:</span>
          <div className="flex gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="bulkMode" value="upsert"
                checked={bulkMode === 'upsert'}
                onChange={() => setBulkMode('upsert')}
                className="accent-primary"/>
              <span className="text-sm text-gray-700">
                <strong>Agregar / Actualizar</strong>
                <span className="text-xs text-gray-400 ml-1">— seguro para cargas por tandas</span>
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="radio" name="bulkMode" value="replace"
                checked={bulkMode === 'replace'}
                onChange={() => setBulkMode('replace')}
                className="accent-red-500"/>
              <span className="text-sm text-gray-700">
                <strong>Reemplazar lista completa</strong>
                <span className="text-xs text-gray-400 ml-1">— da de baja a los que no estén</span>
              </span>
            </label>
          </div>
          {bulkMode === 'replace' && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700 flex items-start gap-2">
              <span className="mt-0.5">⚠️</span>
              <span>
                <strong>Atención:</strong> Los empleados que no aparezcan en el archivo serán dados de baja.
                Usa este modo solo cuando subas la lista <strong>completa</strong> de la empresa.
              </span>
            </div>
          )}
        </div>

        <p className="text-xs text-gray-400 mt-3">
          💡 Columnas aceptadas: <strong>Numero</strong> (requerido), Nombre, Email, Departamento, Puesto.
        </p>
        {bulkError && (
          <div className="mt-3 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-sm text-red-700">
            ❌ {bulkError}
          </div>
        )}
        </div>
      </div>

      {bulkResult && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-4">
          <p className="font-semibold text-blue-800 mb-2">✅ Carga completada
            <span className="text-xs font-normal text-blue-500 ml-2">
              ({bulkResult.mode === 'replace' ? 'Reemplazar lista completa' : 'Agregar / Actualizar'})
            </span>
          </p>
          <div className="flex gap-4 text-sm flex-wrap">
            <span className="text-green-700">🟢 {bulkResult.created} creados</span>
            <span className="text-blue-700">🔵 {bulkResult.updated} actualizados</span>
            {bulkResult.mode === 'replace' && (
              <span className="text-gray-600">⚫ {bulkResult.deactivated} dados de baja</span>
            )}
          </div>
          {bulkResult.errors?.length > 0 && (
            <div className="text-red-600 text-xs mt-2">{bulkResult.errors.join(' | ')}</div>
          )}
        </div>
      )}

      {/* Gestión masiva de servicios */}
      <BulkServicesPanel compacto={compacto}
        clientId={filterClient || session?.client_id}
        clients={clients}
        isSuperAdmin={isSuperAdmin}
        session={session}
      />
      </>)}
      </div>

      {/* Lista de empleados */}
      {(() => {
        const inactiveCount = employees.filter(e => !e.active).length
        // Ignora acentos y acepta las palabras en cualquier orden (utils/texto.js)
        const reasignadas = tarjetasReasignadas(employees)
        const visible = (showInactive && veHistorial ? employees : employees.filter(e => e.active))
          .filter(e => coincide(empQ, e.name, e.employee_number))
        const pad = compacto ? 'py-1' : 'py-3'
        return (
      <div className="bg-white rounded-xl shadow overflow-hidden flex flex-col flex-1 min-h-[12rem]">
        <div className="flex items-center justify-between gap-3 px-5 py-3 border-b flex-wrap shrink-0">
          <input value={empQ} onChange={e => setEmpQ(e.target.value)}
            placeholder="Buscar empleado por nombre o número..."
            className="border rounded-lg px-3 py-2 text-sm w-72 focus:outline-none focus:ring-2 focus:ring-primary"/>
          <div className="flex items-center gap-4">
            {inactiveCount > 0 && veHistorial && (
              <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
                <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)}
                  className="accent-primary"/>
                Mostrar inactivos ({inactiveCount})
              </label>
            )}
            <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={compacto}
                onChange={e => setCompacto(guardarPref('empleadosCompacto', e.target.checked))}
                className="accent-primary"/>
              Compacto
            </label>
            <span className="text-xs text-gray-400">{visible.length} de {employees.length}</span>
          </div>
        </div>
        <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 border-b">
            <tr>
              {['No.','Nombre','Departamento','Empresa','Estado','Acciones'].map(h => (
                <th key={h} className={`sticky top-0 z-10 bg-gray-50 whitespace-nowrap text-left px-4 ${compacto ? 'py-1.5' : 'py-3'} text-xs font-semibold text-gray-500 uppercase`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(e => (
              <tr key={e.id} className={`border-b hover:bg-gray-50 ${e.active ? '' : 'bg-gray-50/60'}`}>
                <td className={`px-4 ${pad} font-mono text-xs`}>{e.employee_number}</td>
                <td className={`px-4 ${pad}`}>
                  {e.name || <span className="text-gray-400">—</span>}
                  {/* Un mismo número con titular activo: esto es historial, no un duplicado */}
                  {!e.active && reasignadas.has(String(e.employee_number ?? '').trim()) && (
                    <div className="text-xs text-gray-400 italic">Titular anterior de esta tarjeta</div>
                  )}
                </td>
                <td className={`px-4 ${pad} text-gray-500 text-xs`}>{e.department || '—'}</td>
                <td className={`px-4 ${pad} text-gray-500 text-xs`}>{e.client_name}</td>
                <td className={`px-4 ${pad}`}>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${e.active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                    {e.active ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                <td className={`px-4 ${pad}`}>
                  {!emp.soloLectura && (
                    <div className="flex items-center gap-3">
                      <button onClick={() => openEdit(e)} className="text-primary hover:underline text-xs">Editar</button>
                      {e.active ? (
                        <button onClick={() => setEmpActive(e, 0)} className="text-gray-400 hover:text-gray-600 text-xs">Desactivar</button>
                      ) : (
                        <button onClick={() => setEmpActive(e, 1)} className="text-green-600 hover:underline text-xs">Reactivar</button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={6} className="text-center text-gray-400 py-8 text-sm">
                  {employees.length === 0 ? 'No hay empleados' : `Sin coincidencias para "${empQ}"`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
        )
      })()}

      {modal !== null && (
        <EmpModal
          emp={modal?.id ? modal : null}
          clients={clients}
          onClose={() => setModal(null)}
          onSave={() => { setModal(null); load() }}
          session={session}
        />
      )}
    </div>
  )
}

