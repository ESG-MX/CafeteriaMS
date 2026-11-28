import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import SearchSelect from '../components/SearchSelect'
import SelectorServicio from '../components/SelectorServicio'
import RevisionCenso from '../components/RevisionCenso'
import HorariosServicio from '../components/HorariosServicio'
import { printLabels } from '../utils/labels'
import { profileOf } from '../config/comandaProfiles'
import CamposPiso from '../components/CamposPiso'
import { nombreComensal, ubicacionComensal, rotuloPiso } from '../utils/formato'
import { REGISTRO_VACIO, validarRegistro, armarPayload, agruparPorPiso, alternarLlave, calcularAlto } from '../utils/capturaPiso'
import useUnidad from '../hooks/useUnidad'
import { esForanea, esDePacienteVale, agruparForaneosDelDia, agruparValesPacientes } from '../utils/vales'

const MEALS = [
  { key: 'desayuno', label: 'Desayuno', icon: '🌅' },
  { key: 'comida',   label: 'Comida',   icon: '🍽️' },
  { key: 'cena',     label: 'Cena',     icon: '🌙' },
]

function fmtTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`
}

// Fecha local de hoy en formato YYYY-MM-DD (para el input date)
function localToday() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
// Fecha de nacimiento mínima permitida: hace 123 años (edad máxima razonable)
const MAX_AGE = 123
function minBirthDate() {
  const d = new Date()
  d.setFullYear(d.getFullYear() - MAX_AGE)
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
// Etiqueta amigable de una fecha YYYY-MM-DD relativa a hoy
function dateLabel(ymd) {
  if (ymd === localToday()) return 'hoy'
  const d = new Date(ymd + 'T00:00:00')
  const t = new Date(); t.setDate(t.getDate() + 1)
  const tomorrow = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,'0')}-${String(t.getDate()).padStart(2,'0')}`
  if (ymd === tomorrow) return 'mañana'
  return d.toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })
}


export default function Comandas() {
  const { session } = useAuth()
  const [diets, setDiets]       = useState([])
  const [today, setToday]       = useState([])
  const [windows, setWindows]   = useState(null)
  const [dietId, setDietId]     = useState('')
  const [comments, setComments] = useState('')
  const [saving, setSaving]     = useState(false)
  const [msg, setMsg]           = useState(null) // { ok, text }
  const [showCfg, setShowCfg]   = useState(false)
  const [meal, setMeal]         = useState('desayuno')
  // Fecha seleccionada. Hace DOBLE papel según el formato de la unidad:
  //   · formato manual  → es la fecha del pedido Y la que se lista (como siempre)
  //   · formato autoMeal → solo sirve para CONSULTAR otro día; la fecha de la
  //     comanda la decide el reloj (windows.current), no este control.
  const [selDate, setSelDate]   = useState(localToday())
  // Turno al que se saltó solo al terminar el anterior (null = el del reloj)
  const [adelanto, setAdelanto]     = useState(null)
  const [avisoTurno, setAvisoTurno] = useState('')
  const firstRef = useRef(null)   // primer campo del perfil (para reenfocar)

  const [propuestas, setPropuestas] = useState([])
  const [patientId, setPatientId]   = useState('')
  // Filtro previo por área: con cientos de internados, desplegar la lista
  // completa no sirve. Se acota primero por área y luego se busca el paciente.
  const [areaSel, setAreaSel]       = useState('')
  const BLANK_FIELDS = { bed: '', patient_name: '', birth_date: '', department: '', consistency: '', double_portion: [], double_tray: false }
  const [fields, setFields] = useState(BLANK_FIELDS)
  const setField = (k, v) => setFields(f => ({ ...f, [k]: v }))
  // Captura POR PISO (formato simple): { floor, lines } — ver components/CamposPiso.jsx
  const [piso, setPiso] = useState(REGISTRO_VACIO)
  const enviandoPiso = useRef(false)   // doble clic: el estado tarda un render en reflejarse
  // Pisos CONTRAÍDOS en el panel de hoy (por llave). Lo nuevo nace desplegado.
  const [cerrados, setCerrados] = useState(() => new Set())

  const clientId = session?.client_id
  const isAdmin  = session?.role === 'super_admin' || session?.role === 'admin_empresa'

  /* Configuración de la unidad: qué formato se captura, si el reloj asigna el
     servicio y si lleva censo. ⚠️ Mientras no llegue, `usesCensus` es null =
     TODAVÍA NO SE SABE y la pantalla no dibuja ninguna de las dos vistas. Con
     un default alcanzaba a pintarse el formulario individual y saltaba a la
     revisión al responder la config. */
  const { unidad, error: configError } = useUnidad(clientId)
  const mode       = unidad?.modoComanda ?? null
  const autoMeal   = !!unidad?.autoMeal
  const usesCensus = unidad ? unidad.usaCenso : null

  const profile = profileOf(mode)
  const detailed = mode === 'detailed'
  // Formato SIMPLE sin censo: se captura un piso con N dietas. El detallado sigue por paciente.
  const pisoMode = !detailed && !usesCensus

  /* Alto de la rejilla con captura por piso: se MIDE (ver `calcularAlto`) al montar, al
     cambiar el tamaño de la ventana y cuando cambia lo que hay encima (panel de Horarios,
     aviso de error). Solo de `lg` para arriba; en pantallas chicas todo fluye. */
  const rejillaRef = useRef(null)
  const [altoRejilla, setAltoRejilla] = useState(null)
  useLayoutEffect(() => {
    if (!pisoMode) { setAltoRejilla(null); return }
    const medir = () => {
      const el = rejillaRef.current
      if (!el || window.innerWidth < 1024) return setAltoRejilla(null)
      setAltoRejilla(calcularAlto(window.innerHeight, el.getBoundingClientRect().top + window.scrollY))
    }
    medir()
    window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  }, [pisoMode, usesCensus, showCfg, !!configError])

  // Solo con auto_meal: lo que se capturaría en este momento, resuelto por el
  // servidor con los horarios de la unidad. El capturista no lo elige.
  const current = autoMeal ? windows?.current : null

  const loadToday = async () => {
    if (!clientId) return
    const { data } = await api.get('/comandas', { params: { client_id: clientId, date: selDate } })
    setToday(data)
  }
  const loadWindows = async () => {
    if (!clientId) return
    const { data } = await api.get('/comandas/windows', { params: { client_id: clientId } })
    setWindows(data)
  }

  useEffect(() => {
    if (!clientId) return
    // dietas propias de la unidad (si no tiene, las globales)
    api.get('/diets', { params: { client_id: clientId, fallback: 1 } }).then(r => setDiets(r.data))
    loadWindows()
  }, [clientId])
  useEffect(() => { loadToday() }, [clientId, selDate])

  /* Propuestas del día: sirven de DOS cosas a la vez — la lista del buscador de
     pacientes y la fuente de la precarga (dieta y consistencia de su última
     comanda del internamiento actual). Por eso se pide una sola vez. */
  useEffect(() => {
    if (!clientId || !usesCensus) return
    const fecha = current?.service_date || selDate
    const meal  = current?.meal
    api.get('/patients/proposals', { params: { client_id: clientId, date: fecha, meal } })
      .then(r => setPropuestas(r.data))
      .catch(() => setPropuestas([]))
  }, [clientId, usesCensus, current?.service_date, current?.meal])

  // Al elegir un paciente se rellenan sus datos; los de identidad los vuelve a
  // resolver el servidor con el patient_id, esto es solo para que se vean.
  const elegirPaciente = (p) => {
    setPatientId(p ? String(p.patient_id) : '')
    if (!p) { setFields(f => ({ ...f, patient_name: '', birth_date: '', department: '' })); return }
    setFields(f => ({
      ...f,
      patient_name: p.name,
      birth_date: (p.birth_date || '').slice(0, 10),
      department: p.department || '',
      consistency: p.consistency || '',
    }))
    setDietId(p.diet_id ? String(p.diet_id) : '')
  }
  const propuestaSel = propuestas.find(p => String(p.patient_id) === String(patientId))

  /* Servicio y fecha que se están revisando. Con auto_meal el reloj propone
     (windows.current); cuando el turno queda sin pendientes, se salta SOLO al
     siguiente (`adelanto`) para no esperar a que cierre la ventana. El servidor
     solo acepta servicios hacia adelante. */
  const proximos = current ? (windows?.upcoming || [current]) : []
  const slotSel  = proximos.find(o => o.meal === adelanto) || proximos[0] || null
  const mealActivo  = autoMeal ? (slotSel?.meal || 'desayuno') : meal
  const fechaActiva = autoMeal ? (slotSel?.service_date || selDate) : selDate

  // Salta al siguiente turno cuando el actual ya no tiene pendientes.
  const pasarAlSiguiente = () => {
    const i = proximos.findIndex(o => o.meal === mealActivo && o.service_date === fechaActiva)
    const sig = proximos[i + 1]
    if (!sig) return                       // no hay más: se queda donde está
    const info = MEALS.find(m => m.key === sig.meal)
    setAdelanto(sig.meal)
    setAvisoTurno(`${MEALS.find(m => m.key === mealActivo)?.label} completo. `
      + `Ahora estás capturando ${info?.label} · ${dateLabel(sig.service_date)}.`)
  }

  // Áreas que REALMENTE tienen internados hoy, con su conteo. Se sacan de las
  // propuestas y no del catálogo: ofrecer un área vacía solo estorba.
  const areas = [...propuestas.reduce((m, p) => {
    const a = p.department || '— Sin área —'
    return m.set(a, (m.get(a) || 0) + 1)
  }, new Map())].sort((a, b) => a[0].localeCompare(b[0]))

  const pacientesFiltrados = areaSel
    ? propuestas.filter(p => (p.department || '— Sin área —') === areaSel)
    : propuestas

  // Cambiar de área descarta al paciente elegido si ya no pertenece a ella:
  // dejarlo seleccionado y fuera de la lista es la receta para capturar mal.
  const cambiarArea = (a) => {
    setAreaSel(a)
    if (patientId && a && propuestaSel && (propuestaSel.department || '— Sin área —') !== a)
      elegirPaciente(null)
  }

  // La pantalla se queda abierta horas: sin esto, al cruzar una hora de cierre
  // seguiría anunciando el servicio anterior. El servidor manda de todos modos
  // (deriva el suyo al insertar), pero la etiqueta quedaría mintiendo.
  useEffect(() => {
    if (!clientId) return
    const t = setInterval(loadWindows, 60_000)
    return () => clearInterval(t)
  }, [clientId])

  const submit = async (e) => {
    e.preventDefault()
    if (usesCensus && detailed && !patientId)
      return setMsg({ ok: false, text: 'Elige al paciente del censo' })
    // Validación dirigida por el perfil: recorre sus campos obligatorios.
    // Con censo, la identidad la pone el servidor desde el padrón — no se valida aquí.
    for (const f of profile.fields) {
      if (!f.required) continue
      if (usesCensus && ['patient_name', 'birth_date', 'department'].includes(f.key)) continue
      if (f.type === 'birthdate') {
        if (!fields.birth_date)                 return setMsg({ ok: false, text: 'Indica la fecha de nacimiento' })
        if (fields.birth_date > localToday())   return setMsg({ ok: false, text: 'La fecha de nacimiento no puede ser futura' })
        if (fields.birth_date < minBirthDate()) return setMsg({ ok: false, text: `La edad no puede superar los ${MAX_AGE} años` })
      } else if (!String(fields[f.key] ?? '').trim()) {
        return setMsg({ ok: false, text: `${f.label} es obligatorio` })
      }
    }
    if (!dietId) return setMsg({ ok: false, text: 'Selecciona una dieta' })
    setSaving(true)
    setMsg(null)
    try {
      // Con auto_meal el servicio y la fecha NO se mandan: los deriva el servidor
      // del reloj de la unidad (y los ignoraría igual). Sin la bandera se mandan
      // como siempre. El servidor guarda solo los campos del modo.
      const { data: creada } = await api.post('/comandas', {
        client_id: clientId, diet_id: Number(dietId),
        ...(autoMeal ? {} : { meal, service_date: selDate }),
        ...(patientId ? { patient_id: Number(patientId) } : {}),
        comments: comments.trim(),
        bed_number: (fields.bed || '').trim(),
        patient_name: (fields.patient_name || '').trim(),
        birth_date: fields.birth_date || null,
        department: (fields.department || '').trim(),
        consistency: (fields.consistency || '').trim(),
        double_portion: fields.double_portion,
        double_tray: fields.double_tray,
      })
      const headline = fields.patient_name?.trim() || `Piso ${(fields.bed || '').trim()}`
      // Se confirma EN QUÉ servicio cayó: como ya no lo elige el capturista,
      // el acuse es la única forma de que lo vea sin ir a buscarlo a la lista.
      const destino = MEALS.find(m => m.key === creada.meal)?.label || creada.meal
      setMsg({ ok: true, text: `${headline} → ${destino} de ${dateLabel(creada.service_date)}` })
      // Si la comanda cayó en otro día (ya cerraron los servicios de hoy), mueve
      // la vista para que no parezca que no se guardó.
      if (creada.service_date && creada.service_date !== selDate) setSelDate(creada.service_date)
      // Limpia los campos del perfil salvo los marcados con keep (ej. consistencia)
      setFields(f => {
        const next = { ...f }
        for (const fld of profile.fields) {
          if (fld.keep) continue
          if (fld.type === 'double') { next.double_portion = []; next.double_tray = false }
          else next[fld.key] = BLANK_FIELDS[fld.key]
        }
        return next
      })
      setComments('')
      setPatientId('')   // el siguiente paciente se vuelve a elegir del censo
      // dieta, consistencia (keep) y servicio se conservan para capturar varias seguidas
      loadToday()
      setTimeout(() => firstRef.current?.focus(), 50)
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Error al registrar' })
    } finally { setSaving(false) }
  }

  /* Captura por piso: UNA petición con todas las dietas, que el servidor valida
     completas antes de crear ninguna. Al terminar se vacían piso y líneas; el
     servicio y la fecha se conservan para capturar el siguiente piso. */
  const submitPiso = async (e) => {
    e.preventDefault()
    if (enviandoPiso.current) return
    const err = validarRegistro(piso)
    if (err) return setMsg({ ok: false, text: err })
    enviandoPiso.current = true
    setSaving(true)
    setMsg(null)
    try {
      const { data } = await api.post('/comandas/floor', armarPayload(piso, {
        client_id: clientId,
        ...(autoMeal ? {} : { meal, service_date: selDate }),
      }))
      const destino = MEALS.find(m => m.key === data.meal)?.label || data.meal
      setMsg({ ok: true, text: `${rotuloPiso(data.floor)} · ${data.created} dieta(s) → ${destino} de ${dateLabel(data.service_date)}` })
      // Si cayó en otro día (ya cerraron los servicios de hoy), la vista lo sigue.
      if (data.service_date && data.service_date !== selDate) setSelDate(data.service_date)
      setPiso(REGISTRO_VACIO)
      loadToday()
      setTimeout(() => firstRef.current?.focus(), 50)
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Error al registrar' })
      loadToday()   // si el guardado quedó a medias, que se vea lo que SÍ entró
    } finally {
      enviandoPiso.current = false
      setSaving(false)
    }
  }

  /* Los vales de FORÁNEOS van aparte, en UNA tarjeta «Vales Personal Foráneos»; el resto se agrupa por piso. */
  const gruposPiso = agruparPorPiso(today.filter(c => !esForanea(c) && !esDePacienteVale(c)))
  const valesPac   = agruparValesPacientes(today)
  const foraneos   = agruparForaneosDelDia(today)
  const soloPisos  = gruposPiso.filter(g => g.tipo === 'piso')
  const llavesContraibles = [...soloPisos.map(g => g.llave),
    ...(valesPac ? [valesPac.llave, ...valesPac.vales.flatMap(v => [v.llave, ...v.servicios.flatMap(s => s.pisos.map(p => p.llave))])] : []),
    ...(foraneos ? [foraneos.llave, ...foraneos.vales.map(v => v.llave)] : [])]

  // Resumen del día por servicio
  const counts = today.reduce((a, c) => { a[c.meal] = (a[c.meal]||0)+1; return a }, {})

  // ── Impresión de etiquetas sin duplicar ──
  // "Imprimir nuevas" toma solo las NO impresas y las marca; reimprimir es manual.
  const unprinted = today.filter(c => !c.label_printed_at)
  const printNew = async () => {
    if (!unprinted.length) return
    printLabels(unprinted, session?.client_name)
    try {
      await api.post('/comandas/mark-printed', { client_id: clientId, ids: unprinted.map(c => c.id) })
      loadToday()
    } catch { /* si falla el marcado, no bloquea la impresión */ }
  }
  const reprintOne = (c) => printLabels([c], session?.client_name)
  const reprintAll = () => printLabels(today, session?.client_name)

  // Layout fluido: aprovecha el ancho disponible en cualquier pantalla y unidad.
  // Los campos que ocupan toda la fila usan `full`; los cortos van a media fila.
  const full = 'sm:col-span-2'

  const inputCls = 'w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary'

  // Renderiza un campo del perfil según su tipo. El primer campo lleva firstRef/autoFocus.
  const renderField = (f, idx) => {
    // Con censo, la identidad del paciente sale del buscador, no de estos campos
    if (usesCensus && ['patient_name', 'birth_date', 'department'].includes(f.key)) return null
    const ref = idx === 0 ? firstRef : null
    const wrap = child => (
      <div key={f.key} className={f.full ? full : ''}>
        <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">{f.label}{f.required ? ' *' : ''}</label>
        {child}
      </div>
    )
    if (f.type === 'bed') return wrap(<>
      <input ref={ref} value={fields.bed} autoFocus={f.autoFocus} maxLength={10} inputMode="text"
        onChange={e => setField('bed', e.target.value.replace(/[^a-zA-Z0-9\- ]/g, '').slice(0, 10))}
        placeholder={f.placeholder} className={inputCls}/>
      {f.help && <p className="text-[11px] text-gray-400 mt-0.5">{f.help}</p>}
    </>)
    if (f.type === 'text') return wrap(
      <input ref={ref} value={fields[f.key]} autoFocus={f.autoFocus} placeholder={f.placeholder}
        onChange={e => setField(f.key, e.target.value)} className={inputCls}/>)
    if (f.type === 'birthdate') return wrap(
      <input ref={ref} type="date" value={fields.birth_date} min={minBirthDate()} max={localToday()}
        onChange={e => setField('birth_date', e.target.value)} className={inputCls}/>)
    if (f.type === 'select') return wrap(
      <select ref={ref} value={fields[f.key]} onChange={e => setField(f.key, e.target.value)} className={inputCls}>
        <option value="">— Selecciona —</option>
        {f.options.map(o => {
          const v = typeof o === 'string' ? o : o.value
          const l = typeof o === 'string' ? o : o.label
          return <option key={v} value={v}>{l}</option>
        })}
      </select>)
    if (f.type === 'double') return wrap(
      <div className="flex gap-2 flex-wrap">
        {f.options.map(o => {
          const on = fields.double_portion.includes(o.value)
          return (
            <button key={o.value} type="button"
              onClick={() => setField('double_portion', on ? fields.double_portion.filter(x => x !== o.value) : [...fields.double_portion, o.value])}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border capitalize transition-colors ${on ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:border-primary/40'}`}>
              {o.label}
            </button>
          )
        })}
        <label className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer flex items-center gap-1.5 ${fields.double_tray ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-white text-gray-600 border-gray-200'}`}>
          <input type="checkbox" checked={fields.double_tray} onChange={e => setField('double_tray', e.target.checked)} className="accent-amber-500"/>
          Doble charola
        </label>
      </div>)
    return null
  }

  /* Hasta saber si la unidad lleva censo no se pinta ninguna de las dos
     pantallas: dibujar la que no es y cambiarla se ve como que cargó dos veces. */
  if (usesCensus === null && !configError) return (
    <div className="w-full">
      <h1 className="text-2xl font-bold text-gray-800 mb-5">Comandas</h1>
      <div className="bg-white rounded-xl shadow text-center py-16 text-gray-400 text-sm">
        Cargando…
      </div>
    </div>
  )

  return (
    <div className="w-full">
      {configError && (
        <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm">
          ⚠️ {configError}
        </div>
      )}
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Comandas</h1>
          {session?.client_name && (
            <p className="text-primary font-medium mt-0.5 text-sm">🏥 {session.client_name}</p>
          )}
        </div>
        {isAdmin && (
          <button onClick={() => setShowCfg(v => !v)}
            className="text-xs border rounded-lg px-3 py-1.5 text-gray-600 hover:bg-gray-50">
            ⚙️ Horarios
          </button>
        )}
      </div>

      {/* Horarios: aquí solo se CONSULTAN. Los define el ADC (o el operador) desde
          Configuración — ver CLAUDE.md → Ventana de servicio. */}
      {isAdmin && showCfg && windows && (
        <HorariosServicio windows={windows} readOnly />
      )}

      {/* ── Con censo, la REVISIÓN es lo ÚNICO que hace el capturista ─────
          La captura individual se retiró de aquí: lo que no está en el padrón
          entra como VALE por el ADC (pantalla /vales), que es quien recibe el
          papel firmado del hospital. Así el capturista no tiene forma de
          registrar una comanda sin respaldo. */}
      {usesCensus ? (
        <div className="bg-white rounded-xl shadow p-5">
          <div className="flex items-baseline justify-between gap-3 flex-wrap mb-4">
            <h2 className="text-sm font-semibold text-gray-700">
              Propuestas para {MEALS.find(m => m.key === mealActivo)?.icon}{' '}
              {MEALS.find(m => m.key === mealActivo)?.label}
              <span className="text-gray-400 font-normal"> · {dateLabel(fechaActiva)}</span>
            </h2>
            <p className="text-[11px] text-gray-400">
              Revisa dieta y consistencia antes de confirmar. Nada llega a cocina sin confirmar.
            </p>
          </div>

          {/* Aviso del salto automático. Cambiar de turno en silencio haría
              pensar que se perdió lo capturado. */}
          {avisoTurno && (
            <div className="mb-4 bg-green-50 border border-green-200 text-green-800 px-4 py-2 rounded-lg text-sm">
              ✅ {avisoTurno}
            </div>
          )}
          <RevisionCenso
            clientId={clientId}
            diets={diets}
            meal={mealActivo}
            serviceDate={fechaActiva}
            mealLabel={MEALS.find(m => m.key === mealActivo)?.label || mealActivo}
            onConfirmado={() => { loadToday(); loadWindows(); setAvisoTurno('') }}
            onTurnoCompleto={autoMeal ? pasarAlSiguiente : undefined}
          />

        </div>
      ) : (
      /* Con captura por piso las dos tarjetas ocupan TODO el alto disponible y no
         crecen con el contenido: lo que sobra se desplaza dentro de cada una. */
      <div ref={rejillaRef} style={pisoMode && altoRejilla ? { height: altoRejilla } : undefined}
        className="grid gap-5 lg:grid-cols-3">
        {/* ── Formulario de captura (2/3 en pantallas grandes, 2 columnas de campos) ── */}
        <form onSubmit={pisoMode ? submitPiso : submit}
          className={`bg-white rounded-xl shadow p-5 grid sm:grid-cols-2 gap-4 lg:col-span-2 ${
            pisoMode
              /* la fila de la lista de dietas (la 4.ª) es la que se estira */
              ? 'h-fit lg:h-full lg:min-h-0 lg:grid-rows-[auto_auto_auto_minmax(0,1fr)_auto]'
              : 'h-fit'}`}>
          {autoMeal ? (
            /* ── El horario decide servicio y fecha: el capturista solo lo ve ── */
            <div className={`${full} flex items-center justify-between gap-3 flex-wrap
                             rounded-lg border border-primary/30 bg-primary/5 px-4 py-3`}>
              <div>
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wide">Se registrará como</p>
                {current ? (
                  <p className="text-lg font-bold text-gray-800 leading-tight">
                    {MEALS.find(m => m.key === current.meal)?.icon}{' '}
                    {MEALS.find(m => m.key === current.meal)?.label}
                    <span className="text-sm font-medium text-gray-400"> · {dateLabel(current.service_date)}</span>
                  </p>
                ) : (
                  <p className="text-sm text-gray-400">Cargando horario…</p>
                )}
              </div>
              {current && (
                <p className="text-[11px] text-gray-500 text-right">
                  {current.rollover
                    ? <>Los servicios de hoy ya cerraron<br/>Se captura para <strong>{dateLabel(current.service_date)}</strong></>
                    : <>Cierra a las <strong>{current.deadline_label}</strong></>}
                </p>
              )}
            </div>
          ) : (
            /* ── Formato manual (unidades de cama): se eligen a mano ── */
            <>
              {/* Fecha del pedido */}
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Fecha del pedido</label>
                <input type="date" value={selDate} min={localToday()}
                  onChange={e => setSelDate(e.target.value || localToday())}
                  className="w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"/>
                {selDate !== localToday() && (
                  <p className="text-[11px] text-amber-600 mt-1">📅 Capturando para <strong>{dateLabel(selDate)}</strong> (no hoy)</p>
                )}
              </div>

              {/* Servicio */}
              <div>
                <label className="block text-xs font-semibold text-gray-500 uppercase mb-2">Servicio</label>
                <SelectorServicio value={meal} onChange={setMeal} opciones={MEALS}/>
                {windows?.[meal] && selDate === localToday() && (
                  <p className="text-[11px] text-gray-400 mt-1.5">
                    ⏰ Captura hasta las <strong>{windows[meal].deadline_label}</strong>
                    {windows[meal].lead_label && ` (${windows[meal].lead_label} antes del servicio)`}
                  </p>
                )}
              </div>
            </>
          )}

          {/* ── Paciente del censo (sustituye nombre/nacimiento/área tecleados) ── */}
          {usesCensus && (
            <div className={full}>
              <div className="grid sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
                {/* Paso 1: acotar por área */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Área</label>
                  <select value={areaSel} onChange={e => cambiarArea(e.target.value)} className={inputCls}>
                    <option value="">Todas ({propuestas.length})</option>
                    {areas.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}
                  </select>
                </div>
                {/* Paso 2: elegir al paciente dentro de esa área (o escribir para buscar) */}
                <div>
                  <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Paciente *</label>
                  <SearchSelect
                    options={pacientesFiltrados}
                    value={patientId}
                    onChange={elegirPaciente}
                    getKey={p => p.patient_id}
                    getLabel={p => p.name}
                    renderBadge={p => <span className="text-[11px] text-gray-400">{p.department}</span>}
                    placeholder={
                      !propuestas.length ? 'El censo está vacío'
                      : areaSel ? `Buscar en ${areaSel}…`
                      : 'Escribe o despliega para buscar…'}
                    allowClear
                    clearLabel="— Ninguno —"
                  />
                </div>
              </div>
              {propuestaSel && (
                <p className={`text-[11px] mt-1 ${propuestaSel.prefilled ? 'text-gray-400' : 'text-amber-600'}`}>
                  {propuestaSel.prefilled
                    ? `↩︎ Dieta y consistencia precargadas de su última comanda — verifícalas.`
                    : `⚠️ Sin comanda previa en este internamiento: captura dieta y consistencia.`}
                  {propuestaSel.department && ` · ${propuestaSel.department}`}
                </p>
              )}
            </div>
          )}

          {/* ── Campos del perfil de la unidad (simple, detallado, o el que se agregue) ── */}
          {pisoMode ? (
            /* Cualquier cambio al registro quita el aviso anterior: un «Indica el piso»
               que sigue ahí después de corregirlo (o de quitar todo) solo confunde. */
            <CamposPiso value={piso} onChange={(next) => { setPiso(next); setMsg(null) }}
              diets={diets} pisoRef={firstRef} disabled={saving}/>
          ) : (<>
          {profile.fields.map(renderField)}

          {/* Dieta */}
          <div className={detailed ? full : ''}>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Dieta{detailed ? ' *' : ''}</label>
            <SearchSelect
              options={diets}
              value={dietId}
              onChange={d => setDietId(d ? String(d.id) : '')}
              placeholder="— Selecciona dieta —"
            />
          </div>

          {/* Comentarios */}
          <div className={full}>
            <label className="block text-xs font-semibold text-gray-500 uppercase mb-1.5">Comentarios (opcional)</label>
            <textarea value={comments} onChange={e => setComments(e.target.value)}
              placeholder="Notas para cocina"
              rows={2}
              className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary resize-none"/>
          </div>
          </>)}

          <button type="submit" disabled={saving || (pisoMode && piso.lines.length === 0)}
            className={`bg-primary hover:bg-primary-500 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors disabled:opacity-40 ${full}`}>
            {saving ? 'Registrando...' : 'Registrar comanda'}
          </button>

          {msg && (
            <p className={`text-sm text-center ${full} ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>
              {msg.ok ? '✅ ' : '❌ '}{msg.text}
            </p>
          )}
        </form>

        {/* ── Comandas de hoy ── */}
        <div className={`bg-white rounded-xl shadow p-5 ${pisoMode ? 'lg:h-full lg:min-h-0 flex flex-col' : ''}`}>
          {pisoMode ? (
            /* Formato por piso: barra compacta en lugar del título y los tres
               contadores, para que los pisos aprovechen el espacio. El desglose por
               turno queda en el tooltip del total. */
            <div className="flex items-center justify-between gap-2 flex-wrap bg-navy-900 text-white rounded-lg px-4 py-2.5 mb-3">
              <h2 className="text-sm font-bold">
                Comandas del Día{selDate !== localToday() ? ` · ${dateLabel(selDate)}` : ''}
              </h2>
              <div className="flex items-center gap-2">
                {/* Solo para CONSULTAR otro día (con auto_meal el selector del formulario no existe) */}
                {autoMeal && (
                  <input type="date" value={selDate} title="Ver otro día"
                    onChange={e => setSelDate(e.target.value || localToday())}
                    className="border rounded px-2 py-0.5 text-xs text-gray-700"/>
                )}
                <span title={MEALS.map(m => `${counts[m.key] || 0} ${m.label.toLowerCase()}`).join(' · ')}
                  className="bg-primary text-white text-xs font-bold rounded px-2.5 py-1 whitespace-nowrap">
                  {today.length} Total
                </span>
              </div>
            </div>
          ) : (<>
          <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-gray-700">Comandas de {dateLabel(selDate)}</h2>
            {/* Solo para CONSULTAR otro día — no cambia dónde cae lo que se captura.
                En formato manual sobra: el selector del formulario ya mueve la vista. */}
            {autoMeal && (
              <input type="date" value={selDate} title="Ver otro día"
                onChange={e => setSelDate(e.target.value || localToday())}
                className="border rounded-lg px-2 py-1 text-xs text-gray-600"/>
            )}
            <div className="flex items-center gap-2 flex-wrap">
              {detailed && today.length > 0 && (
                <>
                  <button onClick={printNew} disabled={unprinted.length === 0}
                    className="bg-navy-900 text-white px-3 py-1.5 rounded-lg text-xs font-medium disabled:opacity-40">
                    🏷️ Imprimir nuevas ({unprinted.length})
                  </button>
                  <button onClick={reprintAll}
                    className="text-[11px] text-gray-500 hover:text-gray-700 underline">
                    Reimprimir todas
                  </button>
                </>
              )}
              <span className="text-xs text-gray-400">{today.length} en total</span>
            </div>
          </div>

          {/* Resumen por servicio */}
          <div className="grid grid-cols-3 gap-2 mb-4">
            {MEALS.map(m => (
              <div key={m.key} className="bg-gray-50 rounded-lg py-2 text-center">
                <div className="text-lg font-bold text-gray-800">{counts[m.key] || 0}</div>
                <div className="text-[11px] text-gray-400">{m.label}</div>
              </div>
            ))}
          </div>
          </>)}

          {/* Con varios pisos, contraerlos o desplegarlos todos de un clic */}
          {llavesContraibles.length > 1 && (
            <div className="flex justify-end gap-4 mb-1.5 text-xs text-gray-500">
              <button type="button" onClick={() => setCerrados(new Set())} className="hover:underline">Desplegar todos</button>
              <button type="button" onClick={() => setCerrados(new Set(llavesContraibles))} className="hover:underline">Contraer todos</button>
            </div>
          )}

          {/* ⚠️ Bloque con `space-y`, NO `flex flex-col`: dentro de un contenedor flex
              con altura máxima las tarjetas (overflow-hidden) se ENCOGEN en vez de
              hacer scroll, y al desplegar un piso los demás quedaban aplastados. */}
          {/* La barra de desplazamiento NO se ve, pero el panel sigue desplazándose
              (rueda, trackpad, táctil): `scrollbar-width` en Firefox/Edge nuevos y el
              pseudo-elemento en WebKit. */}
          <div className={`${pisoMode ? 'flex-1 min-h-0 max-h-[34rem] lg:max-h-none' : 'max-h-[34rem]'} overflow-auto space-y-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden`}>
            {today.length === 0 ? (
              <div className="text-center text-gray-400 text-sm py-8">Sin comandas hoy</div>
            ) : (<>
            {gruposPiso.map(g => g.tipo === 'piso' ? (
              /* Las charolas de un mismo piso y turno van en UNA tarjeta, que se
                 contrae al hacer clic en el piso: con 40 dietas, 40 tarjetas
                 sueltas no se pueden leer. */
              <div key={g.llave} className="border border-blue-200 rounded-lg overflow-hidden bg-white">
                <button type="button" onClick={() => setCerrados(s => alternarLlave(s, g.llave))}
                  aria-expanded={!cerrados.has(g.llave)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left bg-blue-50 hover:bg-blue-100">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(g.llave) ? '▸' : '▾'}</span>
                    <span className="font-bold text-blue-900 text-base leading-tight">{rotuloPiso(g.piso)}</span>
                    <span className="text-sm font-medium text-blue-700 shrink-0">· {MEALS.find(m => m.key === g.meal)?.label || g.meal}</span>
                  </span>
                  <span className="text-sm font-semibold text-blue-900 shrink-0">{g.comandas.length}</span>
                </button>
                {!cerrados.has(g.llave) && (
                  /* Una fila por dieta, en dos columnas (la dieta en negrita y su comentario
                     al lado, sin etiquetas) y separadas por una línea tenue. */
                  <div className="px-3 text-sm">
                    {g.comandas.map(c => (
                      /* El espacio vertical va en las CELDAS, no en la fila: así la línea que
                         separa dieta y comentario sale continua de una fila a la siguiente. */
                      <div key={c.id}
                        className="grid grid-cols-[minmax(7rem,38%)_minmax(0,1fr)] border-t border-gray-100 first:border-t-0">
                        <div className="font-bold text-navy-900 py-2 pr-3 border-r border-gray-200">{c.diet_name}</div>
                        <div className="text-gray-700 break-words py-2 pl-3">{c.comments || <span className="text-gray-300">—</span>}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : ((c) => (
              <div key={c.id} className="border border-gray-100 rounded-lg px-3 py-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-gray-800">
                    {nombreComensal(c)}
                  </span>
                  <span className="text-[11px] text-gray-400">{MEALS.find(m=>m.key===c.meal)?.label} · {fmtTime(c.created_at)}</span>
                </div>
                {c.patient_name && (c.bed_number || c.department) && (
                  <div className="text-[11px] text-gray-400">
                    {ubicacionComensal(c)}
                  </div>
                )}
                <div className="text-gray-600 text-xs">{c.diet_name}</div>
                {c.comments && (
                  <div className="text-xs text-black break-words mt-1">
                    <span className="font-bold">COMENTARIO:</span> {c.comments}
                  </div>
                )}
                {detailed && (
                  <div className="flex items-center justify-between mt-1">
                    {c.label_printed_at
                      ? <span className="text-[11px] text-green-600">✓ etiqueta impresa</span>
                      : <span className="text-[11px] text-gray-300">sin imprimir</span>}
                    <button onClick={() => reprintOne(c)} className="text-[11px] text-primary hover:underline">Reimprimir</button>
                  </div>
                )}
              </div>
            ))(g.c))}
            {/* Los vales de PACIENTES, en una sola tarjeta DESPUÉS de las de comanda normal: total de dietas;
                adentro, cada vale (folio) → servicio → piso (se contrae) → dieta, como «Vales del día». */}
            {valesPac && (
              <div className="border border-blue-200 rounded-lg overflow-hidden bg-white">
                <button type="button" onClick={() => setCerrados(s => alternarLlave(s, valesPac.llave))}
                  aria-expanded={!cerrados.has(valesPac.llave)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left bg-blue-50 hover:bg-blue-100">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(valesPac.llave) ? '▸' : '▾'}</span>
                    <span className="font-bold text-blue-900 text-base leading-tight">Vales Pacientes</span>
                  </span>
                  <span className="text-sm font-semibold text-blue-900 shrink-0">{valesPac.total}</span>
                </button>
                {!cerrados.has(valesPac.llave) && (
                  <div className="p-2 space-y-2">
                    {valesPac.vales.map(v => (
                      <div key={v.llave} className="border border-blue-100 rounded-lg overflow-hidden">
                        <button type="button" onClick={() => setCerrados(s => alternarLlave(s, v.llave))}
                          aria-expanded={!cerrados.has(v.llave)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left bg-blue-50 hover:bg-blue-100">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(v.llave) ? '▸' : '▾'}</span>
                            <span className="text-xs font-mono font-bold text-blue-900">{v.folio}</span>
                          </span>
                          <span className="text-xs font-semibold text-blue-900 tabular-nums shrink-0">{v.total} {v.total === 1 ? 'dieta' : 'dietas'}</span>
                        </button>
                        {!cerrados.has(v.llave) && (
                          <div className="p-2 space-y-2">
                            {v.servicios.map(s => (
                              <section key={s.meal}>
                                <div className="flex items-baseline justify-between text-base font-bold text-blue-900 px-1">
                                  <span>{s.label}</span>
                                  {s.pisos.length > 1 && <span className="tabular-nums">{s.total}</span>}
                                </div>
                                <div className="mt-1.5 space-y-1.5">
                                  {s.pisos.map(p => (
                                    <div key={p.llave} className="border border-blue-100 rounded-lg overflow-hidden">
                                      <button type="button" onClick={() => setCerrados(c => alternarLlave(c, p.llave))}
                                        aria-expanded={!cerrados.has(p.llave)}
                                        className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left bg-blue-50 hover:bg-blue-100">
                                        <span className="flex items-center gap-2 min-w-0">
                                          <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(p.llave) ? '▸' : '▾'}</span>
                                          <span className="font-semibold text-blue-900 text-sm">{rotuloPiso(p.piso)}</span>
                                        </span>
                                      </button>
                                      {!cerrados.has(p.llave) && (
                                        <div className="divide-y divide-gray-100 text-sm">
                                          {p.dietas.map(d => (
                                            <div key={d.dieta} className="flex items-baseline justify-between gap-2 px-3 py-1.5">
                                              <span className="font-semibold text-gray-800 break-words">{d.dieta}</span>
                                              <span className="text-gray-600 tabular-nums shrink-0">{d.total}</span>
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </section>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            {/* Una sola tarjeta «Vales Personal Foráneos»: total de raciones de todos los vales; adentro, cada vale
                (folio y su total, se contrae) con sus servicios — como «Vales del día». */}
            {foraneos && (
              <div className="border border-blue-200 rounded-lg overflow-hidden bg-white">
                <button type="button" onClick={() => setCerrados(s => alternarLlave(s, foraneos.llave))}
                  aria-expanded={!cerrados.has(foraneos.llave)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left bg-blue-50 hover:bg-blue-100">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(foraneos.llave) ? '▸' : '▾'}</span>
                    <span className="font-bold text-blue-900 text-base leading-tight">Vales Personal Foráneos</span>
                  </span>
                  <span className="text-sm font-semibold text-blue-900 shrink-0">{foraneos.total}</span>
                </button>
                {!cerrados.has(foraneos.llave) && (
                  <div className="p-2 space-y-2">
                    {foraneos.vales.map(v => (
                      <div key={v.llave} className="border border-blue-100 rounded-lg overflow-hidden">
                        <button type="button" onClick={() => setCerrados(s => alternarLlave(s, v.llave))}
                          aria-expanded={!cerrados.has(v.llave)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left bg-blue-50 hover:bg-blue-100">
                          <span className="flex items-center gap-2 min-w-0">
                            <span className="text-xs text-blue-700 w-3 shrink-0">{cerrados.has(v.llave) ? '▸' : '▾'}</span>
                            <span className="text-xs font-mono font-bold text-blue-900">{v.folio}</span>
                          </span>
                          <span className="text-xs font-semibold text-blue-900 tabular-nums shrink-0">{v.total}</span>
                        </button>
                        {!cerrados.has(v.llave) && (
                          <div className="px-3 text-sm">
                            {v.servicios.map(s => (
                              <div key={s.meal}
                                className="grid grid-cols-[minmax(7rem,38%)_minmax(0,1fr)] border-t border-gray-100 first:border-t-0">
                                <div className="font-bold text-navy-900 py-2 pr-3 border-r border-gray-200">{s.label}</div>
                                <div className="text-gray-700 py-2 pl-3 tabular-nums">{s.total}</div>
                              </div>
                            ))}
                            {/* La nota del vale, como en «Vales del día» */}
                            {v.nota && (
                              <div className="-mx-3 px-3 py-2 border-t border-gray-100 bg-gray-50/60 text-sm text-gray-800 break-words">
                                <span className="text-[11px] font-semibold text-gray-400 uppercase mr-1.5">Nota</span>{v.nota}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            </>)}
          </div>
        </div>
      </div>
      )}

    </div>
  )
}
