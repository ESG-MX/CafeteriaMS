import { useState } from 'react'
import api from '../api'
import { COMANDA_PROFILES } from '../config/comandaProfiles'

// Mismo catálogo que la captura de comandas: censo y colación no pueden
// acabar con listas de áreas distintas.
const AREAS = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'department')?.options || []

const TURNOS = [
  { key: 'colacion_matutina',   label: 'Matutina' },
  { key: 'colacion_vespertina', label: 'Vespertina' },
]

/* Colaciones: se piden por CANTIDAD y por área, no por paciente — así llega el
   papel de enfermería. El turno se ELIGE (no lo deriva el reloj) y no hay
   ventana: el propio formato a veces viene sin hora. */
export default function CapturaColacion({ clientId, serviceDate, onRegistrada }) {
  const vacio = { department: '', meal: 'colacion_matutina', qty: '', comments: '' }
  const [form, setForm] = useState(vacio)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [saving, setSaving] = useState(false)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const submit = async (e) => {
    e.preventDefault()
    setError(''); setOk('')
    if (!form.department) return setError('Elige el área')
    if (!form.qty) return setError('Escribe la cantidad')
    setSaving(true)
    try {
      await api.post('/comandas/colacion', {
        client_id: clientId,
        service_date: serviceDate,
        department: form.department,
        meal: form.meal,
        qty: Number(form.qty),
        comments: form.comments.trim() || null,
      })
      const t = TURNOS.find(t => t.key === form.meal)?.label
      setOk(`${form.qty} colaciones · ${form.department} · ${t}`)
      // Se conserva el área y el turno: llegan varias hojas seguidas del mismo fajo.
      setForm(f => ({ ...vacio, department: f.department, meal: f.meal }))
      onRegistrada?.()
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo registrar')
    } finally { setSaving(false) }
  }

  return (
    <form onSubmit={submit} className="bg-white rounded-xl shadow p-4">
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="font-semibold text-gray-800 text-sm">Colaciones</h3>
        <span className="text-[11px] text-gray-400">Por área, sin nombres</span>
      </div>

      <div className="grid sm:grid-cols-4 gap-3">
        <div className="sm:col-span-2">
          <label className="text-xs text-gray-600 block mb-0.5">Área *</label>
          <select value={form.department} onChange={e => set('department', e.target.value)}
            className="w-full border rounded-lg px-2 py-1.5 text-sm">
            <option value="">Selecciona...</option>
            {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
          </select>
        </div>

        <div>
          <label className="text-xs text-gray-600 block mb-0.5">Turno *</label>
          <select value={form.meal} onChange={e => set('meal', e.target.value)}
            className="w-full border rounded-lg px-2 py-1.5 text-sm">
            {TURNOS.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </div>

        <div>
          <label className="text-xs text-gray-600 block mb-0.5">Cantidad *</label>
          <input type="number" min="1" max="500" value={form.qty}
            onChange={e => set('qty', e.target.value)}
            className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
        </div>
      </div>

      <div className="mt-3">
        <label className="text-xs text-gray-600 block mb-0.5">
          Hora del papel <span className="text-gray-400">(opcional — a veces viene escrita)</span>
        </label>
        <input value={form.comments} onChange={e => set('comments', e.target.value)}
          className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
      </div>

      {error && <p className="text-danger text-xs mt-2">{error}</p>}
      {ok && <p className="text-green-700 text-xs mt-2">✅ Registradas: {ok}</p>}

      <button type="submit" disabled={saving}
        className="w-full bg-primary text-white rounded-lg py-2 text-sm mt-3 disabled:opacity-50">
        {saving ? 'Registrando...' : 'Registrar colaciones'}
      </button>
    </form>
  )
}
