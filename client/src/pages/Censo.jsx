// CENSO DE PACIENTES — padrón de internados (clients.uses_census).
// De aquí salen las comandas propuestas. NO captura dieta ni consistencia:
// se asignan por comanda, en la revisión. Ver "Censo" en CLAUDE.md.
import { useState, useEffect } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import { COMANDA_PROFILES } from '../config/comandaProfiles'
import { descargarArchivo } from '../utils/descargas'
import useCerrarConEsc from '../hooks/useCerrarConEsc'

// Las áreas salen del mismo catálogo que usa la captura de comandas, para que
// el censo y la comanda no acaben con listas distintas.
const AREAS = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'department')?.options || []

const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const MAX_AGE = 123
const minBirthDate = () => {
  const d = new Date(); d.setFullYear(d.getFullYear() - MAX_AGE)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const ymd = v => (v ? String(v).slice(0, 10) : '')
const edad = (birth) => {
  if (!birth) return null
  const b = new Date(ymd(birth) + 'T00:00:00'), h = new Date()
  let a = h.getFullYear() - b.getFullYear()
  const m = h.getMonth() - b.getMonth()
  if (m < 0 || (m === 0 && h.getDate() < b.getDate())) a--
  return a
}

// Sin cama: no es requisito del censo. Los tres primeros son obligatorios.
const BLANK = { name: '', birth_date: '', department: '', discharge_date: '', discharge_time: '', notes: '' }
const inputCls = 'w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary'

// `clientId` viaja en el cuerpo a propósito: para super_admin, scopeClient() lo
// toma de query/body (no del token, porque opera cualquier empresa). Sin él el
// servidor responde "Empresa requerida".
function PacienteModal({ paciente, clientId, onClose, onSaved }) {
  useCerrarConEsc(onClose)
  const [form, setForm] = useState(() => paciente
    ? { name: paciente.name || '', birth_date: ymd(paciente.birth_date), department: paciente.department || '',
        discharge_date: ymd(paciente.discharge_date), discharge_time: paciente.discharge_time || '',
        notes: paciente.notes || '' }
    : BLANK)
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState(null)
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const guardar = async () => {
    setSaving(true); setError(null)
    try {
      const payload = { ...form, client_id: clientId }
      // Un paciente inactivo se REACTIVA (endpoint propio, que apunta al id):
      // pasar por el alta normal dependería de teclear la identidad idéntica y
      // una letra distinta crearía un duplicado.
      const { data } =
        paciente?.id && !paciente.active ? await api.post(`/patients/${paciente.id}/readmit`, payload)
        : paciente?.id                   ? await api.put(`/patients/${paciente.id}`, payload)
        :                                  await api.post('/patients', payload)
      onSaved(data)
    } catch (e) {
      setError(e.response?.data?.error || 'Error al guardar')
    } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5" onClick={e => e.stopPropagation()}>
        <h2 className="text-lg font-bold text-gray-800 mb-1">
          {!paciente?.id ? 'Alta de paciente'
            : paciente.active ? 'Editar paciente' : 'Reingreso de paciente'}
        </h2>
        {paciente?.id && !paciente.active && (
          <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1.5 mb-2">
            ↩︎ Se reactivará su registro y empieza un internamiento nuevo. Verifica el área:
            su dieta y consistencia se pedirán desde cero en la primera comanda.
          </p>
        )}
        <p className="text-[11px] text-gray-400 mb-4">
          La dieta y la consistencia no se capturan aquí: se asignan al revisar la comanda de cada servicio.
        </p>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Nombre *</label>
            <input value={form.name} autoFocus onChange={e => set('name', e.target.value)}
              placeholder="Nombre completo" className={inputCls}/>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Fecha de nacimiento *</label>
            <input type="date" value={form.birth_date} min={minBirthDate()} max={localToday()}
              onChange={e => set('birth_date', e.target.value)} className={inputCls}/>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Área *</label>
            <select value={form.department} onChange={e => set('department', e.target.value)} className={inputCls}>
              <option value="">— Selecciona —</option>
              {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Baja programada</label>
            <input type="date" value={form.discharge_date} min={localToday()}
              onChange={e => set('discharge_date', e.target.value)} className={inputCls}/>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">
              Hora de salida <span className="normal-case font-normal text-gray-400">(opcional)</span>
            </label>
            <input type="time" value={form.discharge_time} disabled={!form.discharge_date}
              onChange={e => set('discharge_time', e.target.value)}
              className={`${inputCls} disabled:bg-gray-50 disabled:text-gray-400`}/>
            <p className="text-[11px] text-gray-400 mt-0.5">
              {form.discharge_time
                ? 'Recibe las comidas que se sirvan antes de esa hora.'
                : 'Sin hora, ese día ya no recibe ninguna comida.'}
            </p>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1">Notas (opcional)</label>
            <textarea value={form.notes} rows={2} onChange={e => set('notes', e.target.value)}
              className={`${inputCls} resize-none`}/>
          </div>
        </div>

        {error && <p className="text-sm text-red-600 mt-3">❌ {error}</p>}

        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50">Cancelar</button>
          <button onClick={guardar} disabled={saving}
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-semibold disabled:opacity-40">
            {saving ? 'Guardando…' : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function Censo() {
  const { session } = useAuth()
  const [pacientes, setPacientes] = useState([])
  const [loading, setLoading]     = useState(true)
  const [verBajas, setVerBajas]   = useState(false)
  const [busca, setBusca]         = useState('')
  const [modal, setModal]         = useState(null)   // null | {} | paciente
  const [msg, setMsg]             = useState(null)
  const [carga, setCarga]         = useState(null)   // resumen de la última carga masiva
  const [subiendo, setSubiendo]   = useState(false)

  const bajarPlantilla = async () => {
    try {
      await descargarArchivo('/patients/template', 'plantilla-censo.xlsx')
    } catch (e) { setMsg({ ok: false, text: e.message }) }
  }

  const exportarCenso = async () => {
    try {
      await descargarArchivo('/patients/export', 'censo-actual.xlsx',
                             { params: { client_id: session?.client_id } })
    } catch (e) { setMsg({ ok: false, text: e.message }) }
  }

  const subirExcel = async (file) => {
    setSubiendo(true); setMsg(null)
    const fd = new FormData()
    fd.append('file', file)
    fd.append('client_id', session?.client_id ?? '')
    try {
      const { data } = await api.post('/patients/bulk-upload', fd)
      setCarga(data)
      cargar()
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Error al subir el archivo' })
    } finally { setSubiendo(false) }
  }

  const cargar = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/patients', {
        params: { client_id: session?.client_id, all: verBajas ? 1 : undefined },
      })
      setPacientes(data)
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'No se pudo cargar el censo' })
    } finally { setLoading(false) }
  }
  useEffect(() => { cargar() }, [session?.client_id, verBajas])

  const darDeBaja = async (p) => {
    if (!confirm(`¿Dar de baja a ${p.name}? Dejará de generar comandas.`)) return
    try {
      await api.delete(`/patients/${p.id}`, { data: { client_id: session?.client_id } })
      setMsg({ ok: true, text: `${p.name} dado de baja` })
      cargar()
    } catch (e) { setMsg({ ok: false, text: e.response?.data?.error || 'Error al dar de baja' }) }
  }

  const guardado = (p) => {
    setModal(null)
    setMsg({ ok: true, text: p.readmitted ? `Reingreso de ${p.name} — se reactivó su registro` : `${p.name} guardado` })
    cargar()
  }

  const filtrados = pacientes.filter(p =>
    !busca.trim() || p.name.toLowerCase().includes(busca.trim().toLowerCase()))
  const activos = pacientes.filter(p => p.active).length

  return (
    <div className="w-full">
      <div className="mb-5 flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Censo de pacientes</h1>
          {session?.client_name && <p className="text-primary font-medium mt-0.5 text-sm">🏥 {session.client_name}</p>}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={bajarPlantilla} title="Archivo vacío para dar de alta pacientes nuevos"
            className="border border-gray-200 text-gray-600 px-3 py-2 rounded-lg text-sm hover:bg-gray-50">
            ⬇️ Plantilla
          </button>
          {/* Exporta el censo CON su ID: al resubirlo se editan esas mismas
              filas, así se puede corregir hasta un nombre mal escrito. */}
          <button onClick={exportarCenso} title="Censo actual con ID, para editarlo y volverlo a subir"
            className="border border-gray-200 text-gray-600 px-3 py-2 rounded-lg text-sm hover:bg-gray-50">
            ✏️ Exportar para editar
          </button>
          <label className={`border border-gray-200 text-gray-600 px-3 py-2 rounded-lg text-sm cursor-pointer hover:bg-gray-50
                             ${subiendo ? 'opacity-40 pointer-events-none' : ''}`}>
            {subiendo ? 'Subiendo…' : '⬆️ Carga masiva'}
            <input type="file" accept=".xlsx" className="hidden"
              onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) subirExcel(f) }}/>
          </label>
          <button onClick={() => setModal({})}
            className="bg-primary hover:bg-primary-500 text-white px-4 py-2 rounded-lg text-sm font-semibold">
            + Alta de paciente
          </button>
        </div>
      </div>

      {/* Resultado de la última carga: se queda en pantalla hasta cerrarlo,
          porque los errores por fila hay que corregirlos en el Excel. */}
      {carga && (
        <div className="bg-white rounded-xl shadow p-4 mb-5 text-sm">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-gray-800">Resultado de la carga</p>
              <p className="text-gray-600 mt-0.5">
                {carga.created} altas · {carga.readmitted} reingresos · {carga.updated} actualizados
                {carga.errors.length > 0 && <span className="text-danger"> · {carga.errors.length} con error</span>}
              </p>
            </div>
            <button onClick={() => setCarga(null)} className="text-gray-400 hover:text-gray-600 text-xs">Cerrar</button>
          </div>
          {carga.errors.length > 0 && (
            <ul className="mt-3 max-h-40 overflow-auto text-xs text-danger space-y-0.5">
              {carga.errors.map((e, i) => (
                <li key={i}>Fila {e.line}{e.name ? ` · ${e.name}` : ''} — {e.error}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl shadow p-5">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div className="flex items-center gap-3 flex-wrap">
            <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Buscar por nombre…"
              className="border rounded-lg px-3 py-1.5 text-sm w-56"/>
            <label className="flex items-center gap-1.5 text-xs text-gray-600 cursor-pointer">
              <input type="checkbox" checked={verBajas} onChange={e => setVerBajas(e.target.checked)}/>
              Incluir dados de baja
            </label>
          </div>
          <span className="text-xs text-gray-400">{activos} internados</span>
        </div>

        {msg && (
          <p className={`text-sm mb-3 ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>
            {msg.ok ? '✅ ' : '❌ '}{msg.text}
          </p>
        )}

        {loading ? (
          <div className="text-center text-gray-400 text-sm py-10">Cargando…</div>
        ) : filtrados.length === 0 ? (
          <div className="text-center text-gray-400 text-sm py-10">
            {busca ? 'Sin coincidencias' : 'El censo está vacío. Da de alta al primer paciente.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] uppercase text-gray-400 border-b">
                  <th className="py-2 pr-3">Paciente</th>
                  <th className="py-2 pr-3">Área</th>
                  <th className="py-2 pr-3">Ingreso</th>
                  <th className="py-2 pr-3">Baja programada</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {filtrados.map(p => (
                  <tr key={p.id} className={`border-b border-gray-50 ${p.active ? '' : 'opacity-50'}`}>
                    <td className="py-2 pr-3">
                      <span className="font-semibold text-gray-800">{p.name}</span>
                      {edad(p.birth_date) !== null && (
                        <span className="text-gray-400 text-xs"> · {edad(p.birth_date)} años</span>
                      )}
                      {!p.active && <span className="ml-2 text-[10px] bg-gray-100 text-gray-500 px-1.5 py-0.5 rounded">baja</span>}
                    </td>
                    <td className="py-2 pr-3 text-gray-600">{p.department || '—'}</td>
                    <td className="py-2 pr-3 text-gray-500 text-xs">{ymd(p.admitted_at) || '—'}</td>
                    <td className="py-2 pr-3 text-xs">
                      {p.discharge_date
                        ? <span className="text-amber-600">
                            📅 {ymd(p.discharge_date)}
                            {p.discharge_time && <span className="text-amber-500"> · {p.discharge_time}</span>}
                          </span>
                        : <span className="text-gray-300">—</span>}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap">
                      {p.active ? (
                        <>
                          <button onClick={() => setModal(p)} className="text-primary hover:underline text-xs mr-3">Editar</button>
                          <button onClick={() => darDeBaja(p)} className="text-danger hover:underline text-xs">Dar de baja</button>
                        </>
                      ) : (
                        <button onClick={() => setModal(p)} className="text-green-600 hover:underline text-xs font-medium">
                          ↩︎ Reactivar
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modal && (
        <PacienteModal paciente={modal.id ? modal : null} clientId={session?.client_id}
          onClose={() => setModal(null)} onSaved={guardado}/>
      )}
    </div>
  )
}
