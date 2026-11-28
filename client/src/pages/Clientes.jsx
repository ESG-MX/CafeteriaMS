import { useState, useEffect, useRef } from 'react'
import api from '../api'
import { COMANDA_PROFILES } from '../config/comandaProfiles'
import SelectorTipoUnidad from '../components/SelectorTipoUnidad'
import { M, tiene } from '../context/modulos'
import { insigniasDe } from '../utils/tipoUnidad'
import useCerrarConEsc from '../hooks/useCerrarConEsc'
import { useAuth } from '../context/AuthContext'
import { esSoloLectura, tieneEmpresasAsignadas } from '../context/permissions'

function Modal({ client, onClose, onSave, soloLectura = false }) {
  useCerrarConEsc(onClose)
  const [form, setForm] = useState(client || { name: '', active: 1, type: 'comedor' })
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)   // guarda de reentrada (atrapa el doble-clic síncrono)

  const save = async () => {
    if (!form.name) return alert('Nombre requerido')
    if (busy.current) return
    busy.current = true
    setSaving(true)
    try {
      if (client?.id) await api.put(`/clients/${client.id}`, form)
      else await api.post('/clients', form)
      onSave()
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { busy.current = false; setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6 max-h-[90vh] overflow-auto">
        <h2 className="text-lg font-bold mb-4">{client?.id ? 'Editar' : 'Nuevo'} Cliente</h2>
        <div className="grid grid-cols-2 gap-3 mb-4">
          {[['name','Nombre*']].map(([k,l]) => (
            <div key={k} className={k==='name'?'col-span-2':''}>
              <label className="text-xs text-gray-600">{l}</label>
              <input value={form[k]||''} onChange={e=>setForm({...form,[k]:e.target.value})}
                className="w-full border rounded px-2 py-1 text-sm mt-0.5"/>
            </div>
          ))}
          <div>
            <label className="text-xs text-gray-600">Tipo de unidad</label>
            <SelectorTipoUnidad value={form.type || 'comedor'}
              onChange={tipo => setForm({ ...form, type: tipo })}/>
          </div>
          <div>
            <label className="text-xs text-gray-600">Estado</label>
            <select value={form.active} onChange={e=>setForm({...form,active:+e.target.value})}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5">
              <option value={1}>Activo</option><option value={0}>Inactivo</option>
            </select>
          </div>
        </div>

        {tiene(form.type, M.HOSPITAL) && (
          <div className="mb-4 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-xs text-blue-700">
            {tiene(form.type, M.COMEDOR)
              ? <>🍽️🏥 Esta unidad lleva <strong>comedor y hospital</strong>: cobro a su plantilla
                  (Scanner) y comandas de pacientes. Las opciones de cada módulo aparecen abajo.</>
              : <>🏥 Esta unidad usará el módulo de <strong>comandas</strong> en lugar del scanner de empleados.</>}
          </div>
        )}
        {tiene(form.type, M.HOSPITAL) && (
          <div className="mb-4">
            <label className="text-xs text-gray-600">Modo de comanda</label>
            <select value={form.comanda_mode || 'simple'} onChange={e=>setForm({...form, comanda_mode:e.target.value})}
              className="w-full border rounded px-2 py-1 text-sm mt-0.5">
              {Object.entries(COMANDA_PROFILES).map(([key, p]) => (
                <option key={key} value={key}>{p.label}</option>
              ))}
            </select>
            <p className="text-[11px] text-gray-400 mt-0.5">{COMANDA_PROFILES[form.comanda_mode || 'simple']?.hint}</p>

            {/* La impresión de cocina (formato de ticket y térmica/etiqueta) vive
                en Configuración: es operación, no alta. Ver CLAUDE.md. */}

            <label className="flex items-start gap-2 mt-3 cursor-pointer">
              <input type="checkbox" className="mt-0.5"
                checked={!!form.manages_diets}
                onChange={e=>setForm({...form, manages_diets: e.target.checked ? 1 : 0})}/>
              <span>
                <span className="text-xs text-gray-600">Administra sus propias dietas</span>
                <span className="block text-[11px] text-gray-400">
                  El admin de la unidad podrá editar su catálogo. Déjalo apagado para
                  clientes estandarizados: usan el catálogo global, que solo el operador modifica.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 mt-3 cursor-pointer">
              <input type="checkbox" className="mt-0.5"
                checked={!!form.uses_census}
                onChange={e=>setForm({...form, uses_census: e.target.checked ? 1 : 0})}/>
              <span>
                <span className="text-xs text-gray-600">Lleva censo de pacientes</span>
                <span className="block text-[11px] text-gray-400">
                  Habilita la pantalla <strong>Censo</strong>: padrón de internados con altas,
                  bajas y bajas programadas, del que salen las comandas propuestas de cada
                  servicio. Apagado, se captura comanda por comanda.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-2 mt-3 cursor-pointer">
              <input type="checkbox" className="mt-0.5"
                checked={!!form.auto_meal}
                onChange={e=>setForm({...form, auto_meal: e.target.checked ? 1 : 0})}/>
              <span>
                <span className="text-xs text-gray-600">El horario asigna el servicio</span>
                <span className="block text-[11px] text-gray-400">
                  El capturista deja de elegir tiempo de comida y fecha: los pone el reloj
                  (capturar 11:00 → cuenta para comida). Apagado, los elige a mano y se le
                  bloquea si la ventana ya cerró.
                </span>
              </span>
            </label>
          </div>
        )}
        {tiene(form.type, M.RETAIL) && (
          <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-700">
            🛒 Esta unidad usará el módulo de <strong>tiendita</strong>: productos, inventario y menús del día (Pick &amp; Go).
          </div>
        )}

        {/* Los SERVICIOS CONTRATADOS se movieron a Configuración → Servicios
            (sep-2026). Aquí vivían junto a la identidad de la empresa siendo lo
            más operativo que existe. Ver BACKLOG §6.10. */}

        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="px-4 py-2 rounded border text-sm">Cancelar</button>
          {/* Solo consulta: no se ofrece guardar (el servidor lo rechazaría igual) */}
          {!soloLectura && (
            <button onClick={save} disabled={saving} className="px-4 py-2 rounded bg-primary text-white text-sm disabled:opacity-50">{saving ? 'Guardando...' : 'Guardar'}</button>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Clientes() {
  const { session } = useAuth()
  const soloLectura = esSoloLectura(session?.role)
  const [clients, setClients] = useState([])
  const [modal, setModal] = useState(null)
  const [importing, setImporting] = useState(false)
  const [importMsg, setImportMsg] = useState(null)
  const [q, setQ] = useState('')
  const [showInactive, setShowInactive] = useState(false)

  const inactiveCount = clients.filter(c => !c.active).length
  const filtered = (showInactive ? clients : clients.filter(c => c.active))
    .filter(c => c.name.toLowerCase().includes(q.trim().toLowerCase()))

  const load = async () => {
    // Una cuenta de empresas asignadas lista solo las suyas (/all es de super_admin).
    const { data } = await api.get(tieneEmpresasAsignadas(session?.role) ? '/clients/mine/all' : '/clients/all')
    setClients(data)
  }

  useEffect(() => { load() }, [])

  const openEdit = async (c) => {
    const res = await api.get(`/clients/${c.id}`)
    setModal({ client: res.data })
  }

  // Guarda de reentrada para las acciones de fila (evita doble-clic → doble log)
  const rowBusy = useRef(false)

  const deactivate = async (c) => {
    if (!window.confirm(`¿Desactivar "${c.name}"? Dejará de aparecer en el login. Es reversible.`)) return
    if (rowBusy.current) return
    rowBusy.current = true
    try { await api.delete(`/clients/${c.id}`); load() }
    finally { rowBusy.current = false }
  }
  const reactivate = async (c) => {
    if (rowBusy.current) return
    rowBusy.current = true
    try { await api.put(`/clients/${c.id}/reactivate`); load() }
    finally { rowBusy.current = false }
  }
  const remove = async (c) => {
    if (!window.confirm(`¿ELIMINAR definitivamente "${c.name}"?\n\nEsto es irreversible. Solo se permite si la empresa no tiene empleados ni historial.`)) return
    if (rowBusy.current) return
    rowBusy.current = true
    try {
      await api.delete(`/clients/${c.id}/permanent`)
      load()
    } catch (e) {
      alert(e.response?.data?.error || 'No se pudo eliminar')
    } finally { rowBusy.current = false }
  }

  const importWarehouses = async () => {
    if (!confirm('Importar los almacenes del catálogo a esta base de datos.\nLos que ya existan (por código) no se duplican.\n\n¿Continuar?')) return
    setImporting(true)
    setImportMsg(null)
    try {
      const { data } = await api.post('/clients/import-warehouses')
      setImportMsg({ ok: true, text: `Importación lista: ${data.created} creados, ${data.updated} ya existían (de ${data.total}).` })
      load()
    } catch (e) {
      setImportMsg({ ok: false, text: e.response?.data?.error || 'Error al importar' })
    } finally { setImporting(false) }
  }

  return (
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="flex items-center justify-between mb-6 shrink-0">
        <h1 className="text-2xl font-bold text-gray-800">Clientes</h1>
        {!soloLectura && (
          <div className="flex gap-2">
            <button onClick={importWarehouses} disabled={importing}
              className="border border-navy-900 text-navy-900 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50 disabled:opacity-40">
              {importing ? 'Importando...' : '📥 Importar almacenes'}
            </button>
            <button onClick={() => setModal({ client: null })}
              className="bg-primary text-white px-4 py-2 rounded-lg text-sm">+ Nuevo Cliente</button>
          </div>
        )}
      </div>

      {importMsg && (
        <div className={`mb-4 rounded-lg px-4 py-2.5 text-sm border
          ${importMsg.ok ? 'bg-green-50 border-green-200 text-green-700' : 'bg-red-50 border-red-200 text-red-700'}`}>
          {importMsg.ok ? '✅ ' : '❌ '}{importMsg.text}
        </div>
      )}

      {/* Buscador (útil con muchos clientes) */}
      <div className="mb-3 flex items-center justify-between gap-3 flex-wrap shrink-0">
        <input value={q} onChange={e => setQ(e.target.value)}
          placeholder="Buscar cliente..."
          className="border rounded-lg px-3 py-2 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-primary"/>
        <div className="flex items-center gap-4">
          {inactiveCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)}
                className="accent-primary"/>
              Mostrar inactivas ({inactiveCount})
            </label>
          )}
          <span className="text-xs text-gray-400">{filtered.length} de {clients.length}</span>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow flex-1 min-h-0 overflow-auto">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>{['Nombre','Tipo','Estado','Acciones'].map(h=><th key={h} className="sticky top-0 z-10 bg-gray-50 whitespace-nowrap text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map(c => (
              <tr key={c.id} className={`border-b hover:bg-gray-50 ${c.active ? '' : 'bg-gray-50/60'}`}>
                <td className="px-4 py-3 font-medium">{c.name}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1">
                    {insigniasDe(c.type).map(i => (
                      <span key={i.modulo}
                        className={`px-2 py-0.5 rounded-full text-xs font-medium ${i.clase}`}>
                        {i.icono} {i.etiqueta}
                      </span>
                    ))}
                  </div>
                </td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${c.active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-600'}`}>
                    {c.active ? 'Activo' : 'Inactivo'}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <button onClick={() => openEdit(c)} className="text-primary hover:underline text-xs">{soloLectura ? 'Ver' : 'Editar'}</button>
                    {soloLectura ? null : c.active ? (
                      <button onClick={() => deactivate(c)} className="text-gray-400 hover:text-gray-600 text-xs">Desactivar</button>
                    ) : (
                      <>
                        <button onClick={() => reactivate(c)} className="text-green-600 hover:underline text-xs">Reactivar</button>
                        <button onClick={() => remove(c)} className="text-red-500 hover:underline text-xs">Eliminar</button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal
          client={modal.client}
          soloLectura={soloLectura}
          onClose={() => setModal(null)}
          onSave={() => { setModal(null); load() }}
        />
      )}
    </div>
  )
}
