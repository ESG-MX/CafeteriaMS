// VALES (rol adc) — comida extraordinaria con papel firmado del hospital.
// Es la única puerta de excepción: el capturista solo revisa el censo, así que
// todo lo que se salga del padrón o del horario pasa por aquí.
// "Autorizado por" es obligatorio: el papel no tiene folio y ese nombre es lo
// único con lo que se reconcilia el cargo.
import { useState, useEffect } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import SearchSelect from '../components/SearchSelect'
import { COMANDA_PROFILES } from '../config/comandaProfiles'
import CapturaColacion from '../components/CapturaColacion'
import CapturaServicioBulk from '../components/CapturaServicioBulk'
import Pestanas from '../components/Pestanas'
import SelectorServicio from '../components/SelectorServicio'
import ValeSimple from '../components/ValeSimple'
import useUnidad from '../hooks/useUnidad'
import { pestanasDeVales, pestanaActiva, esFormatoSimple } from '../utils/vales'

const MEALS = [
  { key: 'desayuno', label: 'Desayuno', icon: '🌅' },
  { key: 'comida',   label: 'Comida',   icon: '🍽️' },
  { key: 'cena',     label: 'Cena',     icon: '🌙' },
]
const campo = k => COMANDA_PROFILES.detailed.fields.find(f => f.key === k)?.options || []
const AREAS          = campo('department')
const CONSISTENCIAS  = campo('consistency')
const DOBLES         = campo('double')

const localToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const MAX_AGE = 123
const minBirthDate = () => {
  const d = new Date(); d.setFullYear(d.getFullYear() - MAX_AGE)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const inputCls = 'w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary'

const BLANCO = {
  meal: 'comida', service_date: localToday(), diet_id: '', consistency: '',
  double_portion: [], double_tray: false, comments: '', vale_authorized_by: '',
}
const NUEVO = { name: '', birth_date: '', department: '' }

export default function Vales() {
  const { session } = useAuth()
  const clientId = session?.client_id

  const [pacientes, setPacientes] = useState([])
  const [diets, setDiets]         = useState([])
  const [hoy, setHoy]             = useState([])
  const [form, setForm]           = useState(BLANCO)
  const [nuevo, setNuevo]         = useState(NUEVO)
  const [esNuevo, setEsNuevo]     = useState(false)   // ¿el paciente aún no está en el censo?
  const [patientId, setPatientId] = useState('')
  const [areaSel, setAreaSel]     = useState('')
  const [guardando, setGuardando] = useState(false)
  const [msg, setMsg]             = useState(null)
  const [tab, setTab]             = useState('vales')
  // Las pestañas dependen del FORMATO de la unidad: simple → Pacientes y Foráneos (con folio y
  // firma); detallado o con censo → el vale de siempre (Demo Company C, sin cambios). Mientras no se
  // sabe (`unidad` null) no se dibuja nada: con un default saldría el formulario equivocado.
  const { unidad } = useUnidad(clientId)
  const pestanas = pestanasDeVales(unidad)
  const activa = pestanaActiva(pestanas, tab)
  const simple = esFormatoSimple(unidad)

  const set = (k, v) => setForm(f => ({ ...f, [k]: v }))

  const cargarPacientes = () => api
    .get('/patients', { params: { client_id: clientId } })
    .then(r => setPacientes(r.data)).catch(() => setPacientes([]))

  const cargarHoy = () => api
    .get('/comandas', { params: { client_id: clientId, date: form.service_date } })
    .then(r => setHoy(r.data.filter(c => c.vale_authorized_by))).catch(() => setHoy([]))

  useEffect(() => {
    if (!clientId || !unidad || simple) return
    cargarPacientes()
    api.get('/diets', { params: { client_id: clientId, fallback: 1 } })
      .then(r => setDiets(r.data)).catch(() => {})
  }, [clientId, unidad, simple])
  useEffect(() => { if (clientId && unidad && !simple) cargarHoy() }, [clientId, unidad, simple, form.service_date])

  const areas = [...new Set(pacientes.map(p => p.department).filter(Boolean))].sort()
  const filtrados = areaSel ? pacientes.filter(p => p.department === areaSel) : pacientes

  const registrar = async (e) => {
    e.preventDefault()
    setMsg(null)

    if (!form.vale_authorized_by.trim())
      return setMsg({ ok: false, text: 'Indica quién autorizó el vale — es el único respaldo del cargo' })
    if (!form.diet_id) return setMsg({ ok: false, text: 'Selecciona la dieta' })
    if (!form.consistency) return setMsg({ ok: false, text: 'Selecciona la consistencia' })
    if (!esNuevo && !patientId) return setMsg({ ok: false, text: 'Elige al paciente o marca "No está en el censo"' })
    if (esNuevo && (!nuevo.name.trim() || !nuevo.birth_date || !nuevo.department))
      return setMsg({ ok: false, text: 'Nombre, fecha de nacimiento y área son obligatorios' })

    setGuardando(true)
    try {
      // Un vale por alta de urgencia da de alta al paciente: si no, mañana nadie
      // le genera comanda y se descubre a la hora de servir.
      let pid = patientId
      if (esNuevo) {
        const { data: p } = await api.post('/patients', { ...nuevo, client_id: clientId })
        pid = p.id
        await cargarPacientes()
      }
      await api.post('/comandas', {
        client_id: clientId, patient_id: Number(pid),
        meal: form.meal, service_date: form.service_date,
        diet_id: Number(form.diet_id), consistency: form.consistency,
        double_portion: form.double_portion, double_tray: form.double_tray,
        comments: form.comments.trim(),
        vale_authorized_by: form.vale_authorized_by.trim(),
      })
      const quien = esNuevo ? nuevo.name : pacientes.find(p => String(p.id) === String(pid))?.name
      setMsg({ ok: true, text: `Vale registrado — ${quien} · ${MEALS.find(m => m.key === form.meal)?.label}` })
      // Se conserva "autorizado por": suelen llegar varios vales del mismo turno
      setForm(f => ({ ...BLANCO, service_date: f.service_date, meal: f.meal, vale_authorized_by: f.vale_authorized_by }))
      setNuevo(NUEVO); setEsNuevo(false); setPatientId('')
      cargarHoy()
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Error al registrar el vale' })
    } finally { setGuardando(false) }
  }

  return (
    <div className="w-full">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-800">Vales</h1>
        {session?.client_name && <p className="text-primary font-medium mt-0.5 text-sm">🏥 {session.client_name}</p>}
      </div>

      {/* Pestañas y no un formulario que crece: pasó con Métodos de Cobro —se
          fue llenando, todo se empujó hacia abajo— y terminó siendo
          Configuración con pestañas. Lo que agrupa esta pantalla es que TODO
          llega en papel y NO viene del censo.
          ⚠️ Compartir pestaña no las vuelve vales: cada una guarda su propio
          origen, así el filtro del historial sigue distinguiendo la excepción
          de la rutina. */}
      {!pestanas ? (
        <p className="text-center text-gray-400 text-sm py-10">Cargando…</p>
      ) : (<>
      <Pestanas activa={activa} onCambio={setTab} opciones={pestanas} />

      {activa === 'pacientes' || activa === 'foraneos' ? (
        <ValeSimple key={activa} tipo={activa === 'foraneos' ? 'foraneo' : 'paciente'} clientId={clientId} />
      ) : activa === 'colaciones' ? (
        <div className="max-w-3xl">
          <CapturaColacion
            clientId={clientId}
            serviceDate={form.service_date}
            onRegistrada={simple ? undefined : cargarHoy}
          />
        </div>
      ) : activa === 'servicios' ? (
        <div className="max-w-3xl">
          <CapturaServicioBulk
            clientId={clientId}
            serviceDate={form.service_date}
            onRegistrada={cargarHoy}
          />
        </div>
      ) : (
      <div className="grid gap-5 lg:grid-cols-3">
        <form onSubmit={registrar} className="bg-white rounded-xl shadow p-5 h-fit lg:col-span-2 grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-xs text-amber-800">
            📄 Solo se captura con el <strong>vale firmado y autorizado</strong> en mano. El cargo se
            factura al precio normal del servicio.
          </div>

          {/* Autorización: es el respaldo, va primero */}
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Autorizado por *</label>
            <input value={form.vale_authorized_by} onChange={e => set('vale_authorized_by', e.target.value)}
              placeholder="Nombre de quien firma el vale" maxLength={255} className={inputCls}/>
            <p className="text-[11px] text-gray-400 mt-0.5">
              El vale no tiene folio: este nombre es lo que permite reconciliar el cargo contra el papel.
            </p>
          </div>

          {/* Servicio y fecha: aquí SÍ se eligen — el papel autoriza salirse del horario */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Servicio *</label>
            <SelectorServicio value={form.meal} onChange={k => set('meal', k)} opciones={MEALS}/>
            <p className="text-[11px] text-gray-400 mt-1">El vale puede ir a un servicio ya cerrado.</p>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Fecha</label>
            <input type="date" value={form.service_date} min={localToday()}
              onChange={e => set('service_date', e.target.value || localToday())} className={inputCls}/>
          </div>

          {/* Paciente: del censo, o alta nueva si el vale viene de un ingreso de urgencia */}
          <div className="sm:col-span-2 border-t pt-4">
            <label className="flex items-center gap-2 cursor-pointer mb-3">
              <input type="checkbox" checked={esNuevo}
                onChange={e => { setEsNuevo(e.target.checked); setPatientId('') }}/>
              <span className="text-xs text-gray-600">
                El paciente <strong>no está en el censo</strong> (ingreso de urgencia — se dará de alta)
              </span>
            </label>

            {esNuevo ? (
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Nombre *</label>
                  <input value={nuevo.name} onChange={e => setNuevo(n => ({ ...n, name: e.target.value }))}
                    placeholder="Nombre completo" className={inputCls}/>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Fecha de nacimiento *</label>
                  <input type="date" value={nuevo.birth_date} min={minBirthDate()} max={localToday()}
                    onChange={e => setNuevo(n => ({ ...n, birth_date: e.target.value }))} className={inputCls}/>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Área *</label>
                  <select value={nuevo.department} onChange={e => setNuevo(n => ({ ...n, department: e.target.value }))}
                    className={inputCls}>
                    <option value="">— Selecciona —</option>
                    {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Área</label>
                  <select value={areaSel} onChange={e => { setAreaSel(e.target.value); setPatientId('') }} className={inputCls}>
                    <option value="">Todas ({pacientes.length})</option>
                    {areas.map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Paciente *</label>
                  <SearchSelect
                    options={filtrados} value={patientId}
                    onChange={p => setPatientId(p ? String(p.id) : '')}
                    getKey={p => p.id} getLabel={p => p.name}
                    renderBadge={p => <span className="text-[11px] text-gray-400">{p.department}</span>}
                    placeholder={pacientes.length ? 'Buscar paciente internado…' : 'El censo está vacío'}
                    allowClear clearLabel="— Ninguno —"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Dieta y consistencia: siempre a mano, no hay precarga en un vale */}
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Dieta *</label>
            <SearchSelect options={diets} value={form.diet_id}
              onChange={d => set('diet_id', d ? String(d.id) : '')} placeholder="— Selecciona dieta —"/>
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Consistencia *</label>
            <select value={form.consistency} onChange={e => set('consistency', e.target.value)} className={inputCls}>
              <option value="">— Selecciona —</option>
              {CONSISTENCIAS.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Doble porción</label>
            <div className="flex gap-2 flex-wrap">
              {DOBLES.map(o => {
                const on = form.double_portion.includes(o.value)
                return (
                  <button key={o.value} type="button"
                    onClick={() => set('double_portion', on
                      ? form.double_portion.filter(x => x !== o.value)
                      : [...form.double_portion, o.value])}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize transition-colors
                      ${on ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40'}`}>
                    {o.label}
                  </button>
                )
              })}
              <label className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer flex items-center gap-1.5
                ${form.double_tray ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-white text-gray-600 border-gray-200'}`}>
                <input type="checkbox" checked={form.double_tray} className="accent-amber-500"
                  onChange={e => set('double_tray', e.target.checked)}/>
                Doble charola
              </label>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Notas (opcional)</label>
            <textarea value={form.comments} rows={2} onChange={e => set('comments', e.target.value)}
              placeholder="Notas para cocina"
              className={`${inputCls} resize-none`}/>
          </div>

          <button type="submit" disabled={guardando}
            className="sm:col-span-2 bg-primary hover:bg-primary-500 text-white font-semibold py-2.5 rounded-lg text-sm disabled:opacity-40">
            {guardando ? 'Registrando…' : 'Registrar vale'}
          </button>

          {msg && (
            <p className={`sm:col-span-2 text-sm text-center ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>
              {msg.ok ? '✅ ' : '❌ '}{msg.text}
            </p>
          )}
        </form>

        {/* Vales del día — para cuadrar contra los papeles al cerrar el turno */}
        <div className="bg-white rounded-xl shadow p-5 h-fit">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-gray-700">Vales del día</h2>
            <span className="text-xs text-gray-400">{hoy.length}</span>
          </div>
          {hoy.length === 0 ? (
            <p className="text-center text-gray-400 text-sm py-8">Sin vales registrados</p>
          ) : (
            <div className="max-h-96 overflow-auto flex flex-col gap-1.5">
              {hoy.map(c => (
                <div key={c.id} className="border border-gray-100 rounded-lg px-3 py-2 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-gray-800">{c.patient_name}</span>
                    <span className="text-[11px] text-gray-400">
                      {MEALS.find(m => m.key === c.meal)?.icon}
                    </span>
                  </div>
                  <div className="text-gray-600 text-xs">{c.diet_name}{c.consistency && ` · ${c.consistency}`}</div>
                  <div className="text-[11px] text-amber-600 mt-0.5">✍️ {c.vale_authorized_by}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      )}
      </>)}
    </div>
  )
}
