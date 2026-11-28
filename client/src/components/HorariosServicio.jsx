// Ventanas de servicio de una unidad hospital: hora de apertura + minutos de
// anticipación con que cierra la captura.
// Se EDITA en Configuración (ADC/el operador) y se VE en Comandas (readOnly).
// Ver CLAUDE.md → Ventana de servicio.
import { useState } from 'react'
import api from '../api'

const MEALS = [
  { key: 'desayuno', label: 'Desayuno', icon: '🌅' },
  { key: 'comida',   label: 'Comida',   icon: '🍽️' },
  { key: 'cena',     label: 'Cena',     icon: '🌙' },
]

// 'HH:MM' menos N minutos → 'HH:MM'. Para mostrar la hora límite en readOnly
// sin volver a pedirla al servidor.
const restaMin = (hhmm, min) => {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number)
  const t = ((h * 60 + m - (Number(min) || 0)) % 1440 + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

export default function HorariosServicio({ windows, clientId, onSaved, readOnly = false }) {
  const [form, setForm] = useState(() => {
    const f = {}
    for (const m of MEALS) f[m.key] = {
      start_time:   windows?.[m.key]?.start_time   ?? '07:00',
      lead_minutes: windows?.[m.key]?.lead_minutes ?? 60,
    }
    return f
  })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  const save = async () => {
    setSaving(true); setError('')
    try {
      /* ⚠️ Se manda number, nunca ''. El servidor toma un valor no numérico como
         el default de 60: mandar el campo vacío guardaría 60 donde se quería 0. */
      const limpio = Object.fromEntries(Object.entries(form).map(([k, v]) =>
        [k, { ...v, lead_minutes: Math.max(0, Number(v.lead_minutes) || 0) }]))
      await api.put('/comandas/windows', { client_id: clientId, windows: limpio })
      onSaved?.()
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudieron guardar los horarios')
    } finally { setSaving(false) }
  }

  const set = (key, patch) => setForm({ ...form, [key]: { ...form[key], ...patch } })

  if (readOnly) {
    return (
      <div className="bg-white rounded-xl shadow p-5 mb-5">
        <h2 className="text-sm font-semibold text-gray-700 mb-1">Horarios de servicio</h2>
        <p className="text-xs text-gray-400 mb-3">Los define el operador desde Configuración.</p>
        <div className="grid grid-cols-3 gap-3">
          {MEALS.map(m => (
            <div key={m.key} className="border border-gray-100 rounded-lg px-3 py-2">
              <div className="text-sm">{m.icon} {m.label}</div>
              <div className="text-xs text-gray-500 mt-0.5">Abre {form[m.key].start_time}</div>
              <div className="text-xs text-gray-400">
                Cierra captura {restaMin(form[m.key].start_time, form[m.key].lead_minutes)}
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="bg-white rounded-xl shadow p-5 mb-5">
      <h2 className="text-lg font-semibold text-gray-800 mb-1">Horarios de servicio</h2>
      <p className="text-xs text-gray-400 mb-3">
        Hora de apertura y cuántos minutos antes se cierra la captura de comandas.
      </p>

      {error && (
        <div className="mb-3 bg-red-50 border border-red-200 text-red-700 px-3 py-1.5 rounded text-sm">{error}</div>
      )}

      <div className="grid grid-cols-[100px_1fr_1fr] gap-2 items-center text-xs font-medium text-gray-400 uppercase mb-1">
        <span>Servicio</span><span>Abre</span><span>Cierra captura (min antes)</span>
      </div>
      {MEALS.map(m => (
        <div key={m.key} className="grid grid-cols-[100px_1fr_1fr] gap-2 items-center mb-2">
          <span className="text-sm">{m.icon} {m.label}</span>
          <input type="time" value={form[m.key].start_time}
            onChange={e => set(m.key, { start_time: e.target.value })}
            className="border rounded px-2 py-1 text-sm"/>
          {/* Se permite '' MIENTRAS se edita: forzar 0 al vaciar dejaba un cero
              pegado que se componía con lo tecleado ("0" + "60" → 060). */}
          <input type="number" min="0" value={form[m.key].lead_minutes}
            onChange={e => {
              const v = e.target.value
              if (v === '' || /^\d{1,4}$/.test(v)) set(m.key, { lead_minutes: v })
            }}
            onBlur={() => { if (form[m.key].lead_minutes === '') set(m.key, { lead_minutes: 0 }) }}
            className="border rounded px-2 py-1 text-sm w-24"/>
        </div>
      ))}
      <div className="flex items-center justify-end gap-3 mt-2">
        <span className="text-xs text-gray-400">0 = la captura llega hasta la hora del servicio</span>
        <button onClick={save} disabled={saving}
          className="bg-primary text-white px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40">
          {saving ? 'Guardando...' : 'Guardar horarios'}
        </button>
      </div>
    </div>
  )
}
