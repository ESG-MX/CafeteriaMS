// Alta y edición de un empleado. La parte de DATOS es genérica; el panel de
// huella que incrusta es lo específico del cobro en comedor.
import { useState, useEffect } from 'react'
import api from '../../api'
import Toggle from '../../components/Toggle'
import ClientSearchSelect from '../../components/ClientSearchSelect'
import FingerprintEnrollPanel from './PanelHuella'

/* ¿Se ofrece enrolar huella con el lector USB en este modal? NO: se hace con el Hikvision.
   Poner en true lo vuelve a mostrar (el cobro por huella USB del Scanner no depende de esto). */
const ENROLAR_HUELLA_USB = false
import useCerrarConEsc from '../../hooks/useCerrarConEsc'
import { esUnidadDual, ofreceIdLector } from '../../utils/empleados'

export default function EmpModal({ emp, clients, onClose, onSave, session }) {
  useCerrarConEsc(onClose)
  const allServices = emp?.companyServices || []
  const isSuperAdmin = session?.role === 'super_admin'
  /* El ID del lector solo lo ven y escriben el operador y el ADC. El servidor igual lo
     ignora para los demás roles: esto solo evita mostrar un campo que no aplica. */
  const puedeRolIdLector = ['super_admin', 'adc'].includes(session?.role)
  const defaultClientId = emp?.id ? emp.client_id : (isSuperAdmin ? '' : session?.client_id || '')

  const [form, setForm] = useState(emp?.id
    ? { employee_number: emp.employee_number, name: emp.name||'', email: emp.email||'', department: emp.department||'', position: emp.position||'', client_id: emp.client_id, active: emp.active, external_employee_id: emp.external_employee_id||'' }
    : { employee_number: '', name: '', email: '', department: '', position: '', client_id: defaultClientId, active: 1, minimal: false, external_employee_id: '' })

  /* Además del rol, solo en unidades DUALES (comedor + hospital). El tipo sale de la empresa
     elegida en el formulario; para quien no elige empresa, de su propia sesión. */
  const tipoUnidad = clients.find(c => String(c.id) === String(form.client_id))?.type
    ?? (String(form.client_id) === String(session?.client_id) ? session?.client_type : undefined)
  /* Métodos de cobro de la unidad elegida: solo se piden si hace falta decidir (rol que puede
     escribir el ID, unidad con comedor que no es dual). Mientras no llegan, el campo no sale. */
  const [metodos, setMetodos] = useState(null)
  const necesitaMetodos = puedeRolIdLector && !!tipoUnidad && !esUnidadDual(tipoUnidad)
  useEffect(() => {
    setMetodos(null)
    if (!necesitaMetodos || !form.client_id) return
    let vigente = true
    api.get(`/clients/${form.client_id}/scan-methods`)
      .then(r => { if (vigente) setMetodos(r.data) })
      .catch(() => {})
    return () => { vigente = false }
  }, [necesitaMetodos, form.client_id])
  const puedeIdLector = puedeRolIdLector && ofreceIdLector(tipoUnidad, metodos)

  // Quien no puede escribir el ID no lo manda: así un PUT suyo jamás lo toca.
  const cuerpo = (extra = {}) => {
    const { external_employee_id, ...resto } = { ...form, ...extra }
    return puedeIdLector ? { ...resto, external_employee_id } : resto
  }

  const [hasTemplate, setHasTemplate] = useState(!!emp?.has_biometric)   // la lista NO trae la plantilla (es del cobro): solo si la tiene

  // Acceso a servicios: { [service_type_id]: { enabled, daily_limit, weekly_limit } }
  const [svcAccess, setSvcAccess] = useState(() => {
    const map = {}
    allServices.forEach(s => { map[s.id] = { enabled: true, daily_limit: 0, weekly_limit: 0 } })
    ;(emp?.services || []).forEach(sa => {
      map[sa.service_type_id] = { enabled: !!sa.enabled, daily_limit: sa.daily_limit, weekly_limit: sa.weekly_limit }
    })
    return map
  })
  const [svcSaving, setSvcSaving] = useState(false)
  const [svcSaved,  setSvcSaved]  = useState(false)
  /* 🚨 Solo se mandan los servicios si alguien los TOCÓ. `svcAccess` arranca con
     enabled:true para los que no tienen fila, así que enviarlos siempre crearía
     autorizaciones que nadie decidió — el mismo error del panel masivo. */
  const [svcDirty,  setSvcDirty]  = useState(false)

  const [saveError, setSaveError] = useState(null)

  const svcPayload = () => allServices.map(s => ({
    service_type_id: s.id,
    enabled:      svcAccess[s.id]?.enabled ? 1 : 0,
    daily_limit:  Number(svcAccess[s.id]?.daily_limit)  || 0,
    weekly_limit: Number(svcAccess[s.id]?.weekly_limit) || 0,
  }))

  /* 🚨 Guarda TODO. Antes este botón mandaba solo `form` y cerraba el modal, así
     que cambiar un límite y darle aquí se veía como guardado exitoso y los
     límites se quedaban igual: viajaban solo por el botón de la sección. */
  const save = async () => {
    if (!form.employee_number || !form.client_id) return setSaveError('Número de empleado y empresa requeridos')
    setSaveError(null)
    try {
      if (emp?.id) {
        await api.put(`/employees/${emp.id}`, cuerpo())
        if (svcDirty) await api.put(`/employees/${emp.id}/services`, svcPayload())
      } else {
        await api.post('/employees', cuerpo())
      }
      onSave()
    } catch (e) {
      const data = e.response?.data
      setSaveError(data?.error || 'Error al guardar')
      // Si el servidor nos dice que existe inactivo, ofrecemos reactivarlo
      if (data?.inactive_id) {
        if (window.confirm(`${data.error}\n\n¿Reactivarlo ahora?`)) {
          try {
            await api.put(`/employees/${data.inactive_id}`, cuerpo({ active: 1 }))
            onSave()
          } catch (e2) { setSaveError(e2.response?.data?.error || 'Error al reactivar') }
        }
      }
    }
  }

  const updateSvc = (svcId, field, val) => {
    setSvcAccess(prev => ({ ...prev, [svcId]: { ...prev[svcId], [field]: val } }))
    setSvcSaved(false)
    setSvcDirty(true)
  }

  const saveServices = async () => {
    setSvcSaving(true)
    try {
      await api.put(`/employees/${emp.id}/services`, svcPayload())
      setSvcSaved(true)
      setSvcDirty(false)
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar servicios') }
    finally { setSvcSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-auto p-6">
        <h2 className="text-lg font-bold mb-4">{emp?.id ? 'Editar' : 'Nuevo'} Empleado</h2>

        {!emp?.id && (
          <div className="mb-4 flex gap-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" checked={!form.minimal} onChange={() => setForm({...form, minimal: false})}/>
              Datos completos
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" checked={!!form.minimal} onChange={() => setForm({...form, minimal: true})}/>
              Solo número de empleado
            </label>
          </div>
        )}

        {/* Datos generales */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div>
            <label className="text-xs text-gray-600">Número de Empleado*</label>
            <input value={form.employee_number}
              onChange={e => setForm({...form, employee_number: e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)})}
              maxLength={16}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
          </div>
          <div>
            <label className="text-xs text-gray-600">Empresa*</label>
            {isSuperAdmin ? (
              <ClientSearchSelect
                clients={clients}
                value={form.client_id}
                onChange={c => setForm({...form, client_id: String(c.id)})}
                placeholder="— Seleccionar —"
              />
            ) : (
              <input
                value={clients.find(c => String(c.id) === String(form.client_id))?.name || session?.client_name || ''}
                readOnly
                className="w-full border rounded px-2 py-1 text-sm mt-0.5 bg-gray-50 text-gray-500 cursor-not-allowed"
              />
            )}
          </div>

          {!form.minimal && <>
            {[['name','Nombre'],['email','Email'],['department','Departamento'],['position','Puesto']].map(([k,l]) => (
              <div key={k}>
                <label className="text-xs text-gray-600">{l}</label>
                <input value={form[k]||''} onChange={e => setForm({...form, [k]: e.target.value})}
                  className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
              </div>
            ))}
            <div>
              <label className="text-xs text-gray-600">Estado</label>
              <select value={form.active} onChange={e => setForm({...form, active: +e.target.value})}
                className="w-full border rounded px-2 py-1 text-sm mt-0.5">
                <option value={1}>Activo</option>
                <option value={0}>Inactivo</option>
              </select>
            </div>
            {puedeIdLector && (
              <div>
                <label className="text-xs text-gray-600">ID Biométrico</label>
                <input value={form.external_employee_id || ''}
                  onChange={e => setForm({...form, external_employee_id: e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 32)})}
                  maxLength={32}
                  className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
                <p className="text-[11px] text-gray-400 mt-0.5">ID asignado en el lector. Vacío = no cobra por terminal.</p>
              </div>
            )}
          </>}
        </div>

        {emp?.id && (
          <>
            {/* Huella biométrica (lector USB). OCULTA a propósito: la huella ya no se enrola aquí
                sino en el Hikvision (terminal biométrica). No se borró para poder reactivarla
                con ENROLAR_HUELLA_USB. Mientras esté en false el panel NI SE MONTA, así que
                tampoco intenta conectarse al servicio local del lector. */}
            {ENROLAR_HUELLA_USB && (
              <FingerprintEnrollPanel
                empId={emp.id}
                hasTemplate={hasTemplate}
                onEnrolled={() => setHasTemplate(true)}
                onCleared={()  => setHasTemplate(false)}
              />
            )}

            {/* Acceso a servicios */}
            <div className="border-t pt-4 mb-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-sm font-semibold">Acceso a servicios</h3>
                  <p className="text-xs text-gray-400 mt-0.5">0 = sin límite</p>
                </div>
                <div className="flex items-center gap-2">
                  {svcSaved && <span className="text-xs text-green-600">✓ Guardado</span>}
                  <button onClick={saveServices} disabled={svcSaving}
                    className="bg-primary text-white px-3 py-1.5 rounded text-xs font-medium disabled:opacity-40">
                    {svcSaving ? 'Guardando...' : '💾 Guardar'}
                  </button>
                </div>
              </div>

              {/* Encabezados */}
              <div className="grid grid-cols-[1fr_56px_72px_72px] gap-2 px-2 pb-1 text-xs font-medium text-gray-400 uppercase">
                <span>Servicio</span>
                <span className="text-center">Acceso</span>
                <span className="text-center">Día</span>
                <span className="text-center">Semana</span>
              </div>

              <div className="space-y-1">
                {allServices.map(svc => {
                  const acc = svcAccess[svc.id] || { enabled: true, daily_limit: 0, weekly_limit: 0 }
                  return (
                    <div key={svc.id}
                      className={`grid grid-cols-[1fr_56px_72px_72px] gap-2 items-center px-2 py-2 rounded-lg border transition-colors
                        ${acc.enabled ? 'bg-green-50/50 border-green-200' : 'bg-gray-50 border-gray-200'}`}>
                      <span className={`text-sm font-medium ${acc.enabled ? 'text-gray-800' : 'text-gray-400'}`}>
                        {svc.name}
                      </span>
                      <div className="flex justify-center">
                        <Toggle enabled={!!acc.enabled} onChange={v => updateSvc(svc.id, 'enabled', v)} />
                      </div>
                      <input type="number" min="0" value={acc.daily_limit ?? ''}
                        disabled={!acc.enabled}
                        onChange={e => updateSvc(svc.id, 'daily_limit', e.target.value === '' ? '' : Math.max(0, +e.target.value))}
                        onBlur={e => updateSvc(svc.id, 'daily_limit', Math.max(0, Number(e.target.value) || 0))}
                        className="border rounded px-1 py-1 text-xs text-center w-full disabled:bg-gray-100 disabled:text-gray-300 focus:outline-none focus:ring-1 focus:ring-primary"/>
                      <input type="number" min="0" value={acc.weekly_limit ?? ''}
                        disabled={!acc.enabled}
                        onChange={e => updateSvc(svc.id, 'weekly_limit', e.target.value === '' ? '' : Math.max(0, +e.target.value))}
                        onBlur={e => updateSvc(svc.id, 'weekly_limit', Math.max(0, Number(e.target.value) || 0))}
                        className="border rounded px-1 py-1 text-xs text-center w-full disabled:bg-gray-100 disabled:text-gray-300 focus:outline-none focus:ring-1 focus:ring-primary"/>
                    </div>
                  )
                })}
              </div>
            </div>
          </>
        )}

        {saveError && (
          <div className="mb-3 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
            ❌ {saveError}
          </div>
        )}
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 rounded border text-sm">Cancelar</button>
          <button onClick={save} className="px-4 py-2 rounded bg-primary text-white text-sm">Guardar</button>
        </div>
      </div>
    </div>
  )
}

// ── Gestión masiva de servicios (tabla con toggles) ───────────────
