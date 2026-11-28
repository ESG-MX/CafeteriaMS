// Acceso a servicios por empleado: habilitado + límites diario/semanal, con
// carga masiva por Excel. Alimenta las reglas del cobro (comedor).
import { useState, useEffect, useRef } from 'react'
import api from '../../api'
import Toggle from '../../components/Toggle'
import ClientSearchSelect from '../../components/ClientSearchSelect'
import { descargarArchivo } from '../../utils/descargas'
import { coincide } from '../../utils/texto'
import { leerPref, guardarPref } from '../../utils/preferencias'

export default function BulkServicesPanel({ clientId, clients, isSuperAdmin, session, compacto = false }) {
  /* `clientId` es la empresa que la pantalla tiene en curso: para super_admin, el filtro; para una cuenta
     de empresas asignadas, la que ELIGIÓ (no la del token); para los demás, la de su token (la página ya
     manda `filterClient || session.client_id`). Con `session.client_id` a secas, una cuenta de empresas
     asignadas veía aquí los servicios de otra empresa distinta a la de la pantalla. */
  const [selectedClient, setSelectedClient] = useState(isSuperAdmin ? (clientId || '') : (clientId || session?.client_id || ''))
  /* La matriz es enorme (cientos de empleados x servicios) y se usa de vez en
     cuando; la lista de abajo es la vista diaria. Arranca plegada, y la
     decision se recuerda en ESTA maquina. */
  const [abierto, setAbierto] = useState(() => leerPref('serviciosAbierto', false))
  const [q, setQ] = useState('')
  const [rows, setRows]           = useState([])
  const [companyServices, setCompanyServices] = useState([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving]   = useState(false)
  const [saved, setSaved]     = useState(false)
  /* 🚨 Las celdas TOCADAS, no un booleano. Antes "Guardar" mandaba la matriz
     completa —195 empleados x 6 servicios = 1,170 escrituras en una petición—
     y App Service la corta a los 230 s: el guardado moría a la mitad.
     Y de paso reescribía a toda la plantilla, otorgando accesos que nadie
     decidió (las celdas sin fila se pintan encendidas). */
  const [tocadas, setTocadas] = useState(() => new Set())
  const dirty = tocadas.size > 0
  const [uploadResult, setUploadResult] = useState(null)
  const [uploadError,  setUploadError]  = useState(null)
  const [uploading,    setUploading]    = useState(false)
  const fileRef = useRef()

  const loadData = async (cid) => {
    if (!cid) return
    setLoading(true)
    try {
      // Una sola petición trae empleados + servicios (sin N+1)
      const [empRes, clientData] = await Promise.all([
        api.get('/employees/with-services', { params: { client_id: cid } }),
        api.get(`/clients/${cid}`),
      ])
      const companyServices = (clientData.data.services || [])
        .filter(s => s.service_active !== 0)
        .map(s => ({ id: s.service_type_id, name: s.service_name }))
      setCompanyServices(companyServices)

      const result = empRes.data.map(emp => {
        const svcMap = {}
        companyServices.forEach(s => { svcMap[s.id] = { enabled: true, daily_limit: 0, weekly_limit: 0 } })
        ;(emp.services || []).forEach(sa => {
          svcMap[sa.service_type_id] = { enabled: !!sa.enabled, daily_limit: sa.daily_limit, weekly_limit: sa.weekly_limit }
        })
        return { id: emp.id, employee_number: emp.employee_number, name: emp.name, services: svcMap }
      })
      setRows(result)
      setTocadas(new Set())
      setSaved(false)
    } finally { setLoading(false) }
  }

  /* Solo se pide al ABRIR: plegada, la pantalla de Empleados se ahorra traer
     cientos de empleados con todos sus accesos. */
  useEffect(() => { if (abierto) loadData(selectedClient) }, [selectedClient, abierto])

  const updateCell = (empId, svcId, field, val) => {
    setRows(prev => prev.map(r =>
      r.id === empId
        ? { ...r, services: { ...r.services, [svcId]: { ...r.services[svcId], [field]: val } } }
        : r
    ))
    setTocadas(prev => new Set(prev).add(`${empId}:${svcId}`))
    setSaved(false)
  }

  const saveAll = async () => {
    setSaving(true)
    try {
      const payload = []
      for (const clave of tocadas) {
        const [empId, svcId] = clave.split(':').map(Number)
        const acc = rows.find(r => r.id === empId)?.services[svcId]
        if (!acc) continue
        payload.push({
          employee_id: empId,
          service_type_id: svcId,
          enabled: acc.enabled ? 1 : 0,
          daily_limit:  Number(acc.daily_limit)  || 0,
          weekly_limit: Number(acc.weekly_limit) || 0,
        })
      }
      await api.post('/employees/services/bulk', payload)
      setSaved(true)
      setTocadas(new Set())
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { setSaving(false) }
  }

  const downloadTemplate = async () => {
    const cid = selectedClient
    if (!cid) return alert('Selecciona una empresa')
    try {
      await descargarArchivo('/employees/services-template', 'servicios_empleados.xlsx',
                             { params: { client_id: cid } })
    } catch (e) { alert(e.message) }
  }

  const uploadTemplate = async (e) => {
    const file = e.target.files[0]
    if (!file) return
    const cid = selectedClient
    if (!cid) { setUploadError('Selecciona una empresa antes de subir'); return }
    setUploading(true)
    setUploadResult(null)
    setUploadError(null)
    const fd = new FormData()
    fd.append('file', file)
    fd.append('client_id', cid)
    try {
      const res = await api.post('/employees/services-bulk-upload', fd)
      setUploadResult(res.data)
      loadData(cid)
    } catch (err) {
      setUploadError(err.response?.data?.error || 'Error al procesar el archivo')
    } finally {
      setUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  /* 🚨 Al reabrir se vuelve a cargar, así que plegar con cambios pendientes los
     descartaría en silencio: se avisa antes. */
  const alternar = () => {
    if (abierto && dirty &&
        !window.confirm('Hay cambios sin guardar en los servicios. ¿Plegar y descartarlos?')) return
    setAbierto(v => guardarPref('serviciosAbierto', !v))
  }
  const pad = compacto ? 'py-0.5' : 'py-2'
  // Ignora acentos y acepta las palabras en cualquier orden (utils/texto.js)
  const visibles = rows.filter(r => coincide(q, r.name, r.employee_number))

  return (
    <div className="bg-white rounded-xl shadow p-5 mb-4">
      <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
        <button type="button" onClick={alternar}
          className="flex items-start gap-2 text-left hover:opacity-80 transition-opacity">
          <span className={`text-gray-400 mt-0.5 transition-transform ${abierto ? 'rotate-90' : ''}`}>▶</span>
          <span>
            <h2 className="text-sm font-semibold text-gray-700">🍽️ Gestión masiva de servicios</h2>
            <p className="text-xs text-gray-400 mt-0.5">
              {abierto
                ? 'Activa/desactiva servicios y define límites por empleado. 0 = sin límite.'
                : 'Plegada. Ábrela para editar accesos y límites por empleado.'}
            </p>
          </span>
        </button>
        <div className={`flex gap-2 flex-wrap ${abierto ? '' : 'hidden'}`}>
          <button onClick={downloadTemplate}
            className="flex items-center gap-1.5 bg-navy-900 hover:opacity-90 text-white px-3 py-1.5 rounded-lg text-xs font-medium">
            ⬇️ Descargar plantilla
          </button>
          <label className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors
            ${uploading ? 'bg-gray-100 text-gray-400 cursor-not-allowed' : 'bg-gray-100 hover:bg-gray-200 text-gray-700'}`}>
            {uploading ? '⏳ Procesando...' : '📤 Subir plantilla'}
            <input type="file" accept=".xlsx" ref={fileRef} onChange={uploadTemplate} className="hidden" disabled={uploading}/>
          </label>
          {dirty && (
            <button onClick={saveAll} disabled={saving}
              className="flex items-center gap-1.5 bg-primary text-white px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-40">
              {saving ? 'Guardando...' : `💾 Guardar ${tocadas.size} cambio${tocadas.size === 1 ? '' : 's'}`}
            </button>
          )}
          {saved && !dirty && <span className="text-xs text-green-600 self-center">✓ Guardado</span>}
        </div>
      </div>

      {abierto && (<>
      {isSuperAdmin && (
        <div className="mb-3 max-w-xs">
          <label className="text-xs text-gray-500 block mb-1">Empresa</label>
          <ClientSearchSelect
            clients={clients}
            value={selectedClient}
            onChange={c => setSelectedClient(String(c.id))}
            placeholder="— Seleccionar —"
          />
        </div>
      )}

      {uploadError && (
        <div className="mb-3 bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">
          ❌ {uploadError}
        </div>
      )}
      {uploadResult && (
        <div className="mb-3 bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm">
          <span className="font-medium text-blue-800">✅ Carga completada: </span>
          <span className="text-blue-700">{uploadResult.updated} empleados actualizados</span>
          {uploadResult.errors?.length > 0 && (
            <div className="text-red-600 text-xs mt-1">{uploadResult.errors.join(' | ')}</div>
          )}
        </div>
      )}

      {rows.length > 0 && (
        <div className="mb-3 flex items-center gap-3 flex-wrap">
          <input value={q} onChange={e => setQ(e.target.value)}
            placeholder="Buscar empleado por nombre o número"
            className="border rounded-lg px-3 py-1.5 text-xs w-72 focus:outline-none focus:ring-2 focus:ring-primary"/>
          <span className="text-xs text-gray-400">{visibles.length} de {rows.length}</span>
        </div>
      )}

      {loading ? (
        <div className="text-center py-8 text-gray-400 text-sm">Cargando...</div>
      ) : rows.length === 0 ? (
        <div className="text-center py-8 text-gray-400 text-sm">
          {selectedClient ? 'No hay empleados activos' : 'Selecciona una empresa'}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b bg-gray-50">
                <th className={`text-left px-3 ${pad} text-gray-500 font-medium whitespace-nowrap`}>Empleado</th>
                {companyServices.map(svc => (
                  <th key={svc.id} className={`px-2 ${pad} text-gray-500 font-medium text-center min-w-[110px]`}>
                    {svc.name}
                    <div className="text-gray-400 font-normal">Acceso / Día / Sem</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibles.map(row => (
                <tr key={row.id} className="border-b hover:bg-gray-50">
                  <td className={`px-3 ${pad} whitespace-nowrap`}>
                    {compacto ? (
                      <div className="flex items-baseline gap-2">
                        <span className="font-medium text-gray-800">{row.name || '—'}</span>
                        <span className="text-gray-400 font-mono text-[10px]">{row.employee_number}</span>
                      </div>
                    ) : (<>
                      <div className="font-medium text-gray-800">{row.name || '—'}</div>
                      <div className="text-gray-400 font-mono">{row.employee_number}</div>
                    </>)}
                  </td>
                  {companyServices.map(svc => {
                    const acc = row.services[svc.id] || { enabled: true, daily_limit: 0, weekly_limit: 0 }
                    return (
                      <td key={svc.id} className={`px-2 ${pad}`}>
                        <div className="flex items-center gap-1 justify-center">
                          <Toggle enabled={!!acc.enabled}
                            onChange={v => updateCell(row.id, svc.id, 'enabled', v)} />
                          <input type="number" min="0" value={acc.daily_limit ?? ''}
                            disabled={!acc.enabled}
                            onChange={e => updateCell(row.id, svc.id, 'daily_limit', e.target.value === '' ? '' : Math.max(0, +e.target.value))}
                            onBlur={e => updateCell(row.id, svc.id, 'daily_limit', Math.max(0, Number(e.target.value) || 0))}
                            className="w-10 border rounded px-1 py-0.5 text-center disabled:bg-gray-100 disabled:text-gray-300 focus:outline-none focus:ring-1 focus:ring-primary"/>
                          <input type="number" min="0" value={acc.weekly_limit ?? ''}
                            disabled={!acc.enabled}
                            onChange={e => updateCell(row.id, svc.id, 'weekly_limit', e.target.value === '' ? '' : Math.max(0, +e.target.value))}
                            onBlur={e => updateCell(row.id, svc.id, 'weekly_limit', Math.max(0, Number(e.target.value) || 0))}
                            className="w-12 border rounded px-1 py-0.5 text-center disabled:bg-gray-100 disabled:text-gray-300 focus:outline-none focus:ring-1 focus:ring-primary"/>
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {visibles.length === 0 && (
            <div className="text-center py-6 text-gray-400 text-sm">Sin coincidencias para "{q}"</div>
          )}
        </div>
      )}
      </>)}
    </div>
  )
}

// ── Página principal ──────────────────────────────────────────────
