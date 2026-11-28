// Dashboard de hospital: comandas del día por servicio y por dieta.
import { useState, useEffect, useCallback, useRef } from 'react'
import api from '../../api'
import { useAuth } from '../../context/AuthContext'
import { getWsUrl, autenticarWs } from '../../utils/ws'
import { nombreComensal, racionesDe, rotuloDieta } from '../../utils/formato'

// ──────────────────────────────────────────────────────────────────
// Dashboard de HOSPITAL — comandas del día por servicio, dietas y camas
// ──────────────────────────────────────────────────────────────────
const HMEALS = [
  { key: 'desayuno', label: 'Desayuno', icon: '🌅', bg: 'bg-amber-50',  border: 'border-amber-200',  text: 'text-amber-700' },
  { key: 'comida',   label: 'Comida',   icon: '🍽️', bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-[#6366F1]' },
  { key: 'cena',     label: 'Cena',     icon: '🌙', bg: 'bg-indigo-50', border: 'border-indigo-200', text: 'text-indigo-700' },
]

const dToday = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}

const getThreeDays = (centerDate) => {
  const days = []
  const today = dToday()
  for (let offset = -1; offset <= 1; offset++) {
    const d = new Date(centerDate + 'T12:00:00')
    d.setDate(d.getDate() + offset)
    const str = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
    const isCenter = offset === 0
    const label = str === today ? 'Hoy' : isCenter ? str : offset === -1 ? 'Anterior' : 'Siguiente'
    days.push({ date: str, label, isCenter, isToday: str === today })
  }
  return days
}

export default function HospitalDashboard() {
  const { session } = useAuth()
  const [data, setData]         = useState({})   // { [dateStr]: comanda[] }
  const [windows, setWindows]   = useState(null)
  const [loading, setLoading]   = useState(true)
  const [wsStatus, setWsStatus] = useState('connecting')
  const [lastRefresh, setLastRefresh] = useState(null)
  const [centerDate, setCenterDate] = useState(dToday())
  const clientId = session?.client_id
  const loadRef = useRef(null)

  const load = useCallback(async () => {
    if (!clientId) { setLoading(false); return }
    try {
      const days = getThreeDays(centerDate)
      const [results, w] = await Promise.all([
        Promise.all(days.map(({ date }) => api.get('/comandas', { params: { client_id: clientId, date } }))),
        api.get('/comandas/windows', { params: { client_id: clientId } }),
      ])
      const newData = {}
      days.forEach(({ date }, i) => { newData[date] = results[i].data })
      setData(newData)
      setWindows(w.data)
      setLastRefresh(new Date())
    } catch (e) { console.error(e) } finally { setLoading(false) }
  }, [clientId, centerDate])

  useEffect(() => { loadRef.current = load }, [load])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const t = setInterval(load, 5 * 60 * 1000)
    return () => clearInterval(t)
  }, [load])

  // Agrega una comanda entrante en memoria (sin recargar todo). Solo si es de
  // esta empresa y de un día visible; dedupe por id. Como el render deriva todo
  // de `data`, los conteos, dietas y panel de comentarios se actualizan solos.
  const applyComanda = useCallback((c) => {
    if (!c || c.client_id !== clientId) return
    setData(prev => {
      if (!(c.service_date in prev)) return prev          // día no visible
      const dayList = prev[c.service_date] || []
      if (dayList.some(x => x.id === c.id)) return prev    // ya está
      return { ...prev, [c.service_date]: [c, ...dayList] }
    })
    setLastRefresh(new Date())
  }, [clientId])
  const applyRef = useRef(null)
  useEffect(() => { applyRef.current = applyComanda }, [applyComanda])

  useEffect(() => {
    let ws, reconnTimer
    const connect = () => {
      ws = new WebSocket(getWsUrl())
      ws.onopen  = () => { autenticarWs(ws); setWsStatus('connected') }
      ws.onclose = () => { setWsStatus('disconnected'); reconnTimer = setTimeout(connect, 3000) }
      ws.onerror = () => {}
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data)
          if (msg.type === 'comanda') applyRef.current?.(msg.data)
        } catch {}
      }
    }
    connect()
    return () => { clearTimeout(reconnTimer); ws?.close() }
  }, [])

  if (loading) return (
    <div className="flex items-center justify-center h-64 text-gray-400 text-sm">Cargando...</div>
  )

  const now = new Date()
  const hour = now.getHours()
  const greeting = hour < 12 ? 'Buenos días' : hour < 19 ? 'Buenas tardes' : 'Buenas noches'
  const dateLabel = now.toLocaleDateString('es-MX', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })

  const days = getThreeDays(centerDate)
  const allWithComments = days.flatMap(({ date, label }) =>
    (data[date] || []).filter(c => c.comments && c.comments.trim()).map(c => ({ ...c, dayLabel: label }))
  )
  const isAtToday = centerDate === dToday()

  const wsInfo = {
    connected:    { dot: 'bg-green-400', label: 'En vivo' },
    disconnected: { dot: 'bg-red-400 animate-pulse', label: 'Sin conexión' },
    connecting:   { dot: 'bg-yellow-400 animate-pulse', label: 'Conectando...' },
  }[wsStatus]

  return (
    <div>
      {/* Encabezado */}
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">{greeting}, {session.username}</h1>
          <p className="text-gray-400 text-sm mt-0.5 capitalize">🏥 {session.client_name} · {dateLabel}</p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <input type="date" value={centerDate} onChange={e => setCenterDate(e.target.value || dToday())}
            className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-gray-600 bg-white shadow-sm"/>
          {!isAtToday && (
            <button onClick={() => setCenterDate(dToday())}
              className="text-xs text-[#6366F1] border border-[#6366F1]/30 rounded-lg px-2.5 py-1.5 bg-white hover:bg-[#6366F1]/5">
              Hoy
            </button>
          )}
          <div className="flex items-center gap-1.5 border border-gray-200 rounded-lg px-3 py-1.5 bg-white shadow-sm">
            <span className={`w-2 h-2 rounded-full ${wsInfo.dot}`} />
            <span className="text-xs text-gray-500">{wsInfo.label}</span>
          </div>
          <button onClick={load}
            className="text-xs text-gray-400 hover:text-gray-600 flex items-center gap-1.5 border border-gray-200 rounded-lg px-3 py-1.5 bg-white shadow-sm transition-colors">
            ↻ Actualizar
            {lastRefresh && <span className="text-gray-300">· {lastRefresh.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })}</span>}
          </button>
        </div>
      </div>

      {/* 3 columnas centradas en la fecha seleccionada */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {days.map(({ date, label, isCenter, isToday }) => (
          <DayColumn
            key={date}
            date={date}
            label={label}
            isCenter={isCenter}
            isToday={isToday}
            comandas={data[date] || []}
            windows={isToday ? windows : null}
          />
        ))}
      </div>

      {/* Comandas con comentarios — agrupadas de los 3 días */}
      <div className="bg-amber-50 rounded-xl shadow-sm border border-amber-200 p-5">
        <div className="flex items-center gap-2 mb-1">
          <h2 className="font-bold text-amber-800">Con comentarios</h2>
          {allWithComments.length > 0 && (
            <span className="text-xs bg-amber-500 text-white rounded-full px-2 py-0.5 font-semibold animate-pulse">
              {allWithComments.length}
            </span>
          )}
        </div>
        <p className="text-xs text-amber-600 mb-3">Pedidos con notas para revisar (los 3 días)</p>
        {allWithComments.length === 0 ? (
          <div className="text-center py-6 text-amber-400 text-sm">Sin comentarios pendientes ✅</div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {allWithComments.map(c => {
              const m = HMEALS.find(x => x.key === c.meal)
              return (
                <div key={`${c.id}-${c.dayLabel}`} className="bg-white rounded-lg border border-amber-200 p-3">
                  <div className="flex items-center justify-between mb-1">
                    {/* El paciente manda; la cama es el respaldo del formato simple.
                        Fijo a "Cama X" salía vacío en unidades con censo, que no
                        usan cama (Demo Company C). Mismo criterio que Cocina e Historial. */}
                    <span className="font-bold text-gray-800 text-sm">
                      {nombreComensal(c)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] text-gray-400 bg-gray-100 rounded-full px-1.5 py-0.5">{c.dayLabel}</span>
                      <span className="text-[11px] text-gray-400">{m?.icon} {m?.label}</span>
                    </div>
                  </div>
                  {/* El área es como se ubica al paciente para atender la nota */}
                  <div className="text-xs text-gray-500 mb-1.5">
                    {[c.diet_name, c.department].filter(Boolean).join(' · ')}
                  </div>
                  <div className="text-sm text-black break-words">
                    <span className="font-bold">COMENTARIO:</span> {c.comments}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

function DayColumn({ date, label, isCenter, isToday, comandas, windows }) {
  const suma = (lista) => lista.reduce((s, c) => s + racionesDe(c), 0)
  const total = suma(comandas)
  const dateStr = new Date(date + 'T12:00:00').toLocaleDateString('es-MX', { weekday: 'short', day: 'numeric', month: 'short' })
  const highlight = isCenter || isToday

  return (
    <div className={`rounded-xl border p-4 ${highlight ? 'bg-white shadow-sm border-gray-200 ring-2 ring-[#6366F1]/30' : 'bg-gray-50 border-gray-200'}`}>
      {/* Cabecera del día */}
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className={`font-bold text-xl ${highlight ? 'text-[#0F172A]' : 'text-gray-500'}`}>{label}</div>
          <div className="text-xs text-gray-400 capitalize">{dateStr}</div>
        </div>
        <div className={`text-3xl font-bold ${highlight ? 'text-[#6366F1]' : 'text-gray-300'}`}>{total}</div>
      </div>

      {/* Servicios */}
      <div className="space-y-3">
        {HMEALS.map(m => {
          const mealComandas = comandas.filter(c => c.meal === m.key)
          const count = suma(mealComandas)
          const w = windows?.[m.key]

          const dietCounts = {}
          for (const c of mealComandas) dietCounts[rotuloDieta(c)] = (dietCounts[rotuloDieta(c)] || 0) + racionesDe(c)
          const dietList = Object.entries(dietCounts).sort((a, b) => b[1] - a[1])
          const maxDiet  = Math.max(...dietList.map(d => d[1]), 1)

          return (
            <div key={m.key} className={`${m.bg} ${m.border} border rounded-lg p-3`}>
              {/* Cabecera del servicio */}
              <div className="flex items-center justify-between mb-2">
                <div className={`text-xs font-semibold uppercase tracking-wide ${m.text}`}>
                  {m.icon} {m.label}
                </div>
                <div className="flex items-center gap-1.5">
                  {w && (
                    <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${w.is_open ? 'bg-green-100 text-green-700' : 'bg-gray-200 text-gray-500'}`}>
                      {w.is_open ? 'Abierto' : 'Cerrado'}
                    </span>
                  )}
                  <span className={`text-2xl font-bold ${m.text}`}>{count}</span>
                </div>
              </div>
              {w && (
                <div className="text-[10px] text-gray-400 mb-2">Cierra captura {w.deadline_label}</div>
              )}

              {/* Dietas */}
              {dietList.length === 0 ? (
                <div className="text-[11px] text-gray-400 text-center py-1">Sin pedidos</div>
              ) : (
                <div className="space-y-1.5">
                  {dietList.map(([name, c]) => (
                    <div key={name}>
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-[12px] text-gray-600 truncate flex-1 mr-2">{name}</span>
                        <span className="text-sm font-bold text-gray-800 shrink-0">{c}</span>
                      </div>
                      <div className="h-1.5 bg-white/70 rounded-full overflow-hidden">
                        <div className={`h-full rounded-full ${m.border.replace('border-', 'bg-').replace('-200', '-400')}`}
                          style={{ width: `${Math.round((c / maxDiet) * 100)}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
