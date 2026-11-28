import { useState } from 'react'
import api from '../api'
const CONCEPTOS = ['Hermanos', 'Hermano Félix', 'Residentes']
const MEALS = [['desayuno', 'Desayuno'], ['comida', 'Comida'], ['cena', 'Cena']]

/* Servicios por CANTIDAD que no son colación. Misma mecánica —una fila con su
   cantidad, sin paciente ni dieta— pero con turno normal: se sirven en
   desayuno, comida o cena.
   ⏳ PROVISIONAL: se rehará al definirse el formato de los tickets del
   hospital, y ahí debería unirse con las colaciones en un solo registro. */
export default function CapturaServicioBulk({ clientId, serviceDate, onRegistrada }) {
  const vacio = { concept: 'Hermanos', meal: 'desayuno', qty: '', comments: '' }
  const [form, setForm] = useState(vacio)
  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [saving, setSaving] = useState(false)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const submit = async (e) => {
    e.preventDefault()
    setError(''); setOk('')
    if (!form.qty) return setError('Escribe la cantidad')
    setSaving(true)
    try {
      await api.post('/comandas/servicio-bulk', {
        client_id: clientId,
        service_date: serviceDate,
        concept: form.concept,
        meal: form.meal,
        qty: Number(form.qty),
        comments: form.comments.trim() || null,
      })
      setOk(`${form.qty} · ${form.concept}`)
      // Se conservan concepto y turno: llegan varias del mismo fajo.
      setForm(f => ({ ...vacio, concept: f.concept, meal: f.meal }))
      onRegistrada?.()
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo registrar')
    } finally { setSaving(false) }
  }

  return (
    <form onSubmit={submit} className="bg-white rounded-xl shadow p-4">
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="font-semibold text-gray-800 text-sm">Servicios adicionales</h3>
        <span className="text-[11px] text-gray-400">Por cantidad, sin nombres</span>
      </div>

      <div className="grid sm:grid-cols-2 gap-2 mb-3">
        {CONCEPTOS.map(c => (
          <button key={c} type="button" onClick={() => set('concept', c)}
            className={`py-2 rounded-lg text-sm border-2 transition-colors
              ${form.concept === c ? 'border-primary bg-primary/10 text-primary font-semibold'
                                   : 'border-gray-200 text-gray-600'}`}>
            {c}
          </button>
        ))}
      </div>

      {/* Sin área: no están internados en un piso, vienen a comer. */}
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs text-gray-600 block mb-0.5">Turno *</label>
          <select value={form.meal} onChange={e => set('meal', e.target.value)}
            className="w-full border rounded-lg px-2 py-1.5 text-sm">
            {MEALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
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
          Referencia del papel <span className="text-gray-400">(opcional — folio, hora…)</span>
        </label>
        <input value={form.comments} onChange={e => set('comments', e.target.value)}
          className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
      </div>

      {error && <p className="text-danger text-xs mt-2">{error}</p>}
      {ok && <p className="text-green-700 text-xs mt-2">✅ Registrado: {ok}</p>}

      <button type="submit" disabled={saving}
        className="w-full bg-primary text-white rounded-lg py-2 text-sm mt-3 disabled:opacity-50">
        {saving ? 'Registrando...' : 'Registrar'}
      </button>
      <p className="text-[11px] text-amber-600 mt-2">
        ⏳ Muestra provisional: se rehará al definirse el formato de los tickets.
      </p>
    </form>
  )
}
