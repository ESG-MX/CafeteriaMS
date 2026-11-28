import { useState, useEffect, useRef } from 'react'
import api from '../api'
import { useAuth, useKeepAlive, can, F } from '../context/AuthContext'
import { printComandaTicket, onQZStatusChange, connect as qzConnect } from '../utils/printer'
import { printLabels } from '../utils/labels'
import PrinterSelect from '../components/PrinterSelect'
import { getWsUrl, autenticarWs } from '../utils/ws'
import { nombreComensal, ubicacionComensal } from '../utils/formato'
import { ordenarComandas } from '../utils/capturaPiso'
import { CONCEPTO_FORANEOS } from '../utils/vales'
import useUnidad from '../hooks/useUnidad'
import { muestraPrecio, ocultaPrecioDeUnidad } from '../utils/precios'

// Tabs de turno para separar/imprimir por servicio
const MEAL_TABS = [['all', 'Todas'], ['desayuno', 'Desayuno'], ['comida', 'Comida'], ['cena', 'Cena'],
                   ['colacion', 'Colaciones']]

const MEAL_LABEL = {
  desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena',
  colacion_matutina: 'Colación matutina', colacion_vespertina: 'Colación vespertina',
}
const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`
}
const fmtHora = s => new Date(s).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' })
const fmtDia  = s => new Date(String(s).slice(0, 10) + 'T00:00:00')
  .toLocaleDateString('es-MX', { weekday: 'long', day: '2-digit', month: 'long' })
// "fruta,proteina" (+ charola) → "Fruta, Proteína, Charola"
const fmtDoble = (portion, tray) => {
  const cap = x => x.charAt(0).toUpperCase() + x.slice(1)
  const list = String(portion || '').split(',').map(x => x.trim()).filter(Boolean)
    .map(x => cap(x === 'proteina' ? 'proteína' : x))
  if (tray === 1 || tray === true || tray === '1') list.push('Charola')
  return list.join(', ') || '—'
}

export default function Cocina() {
  const { session } = useAuth()
  const clientId = session?.client_id

  /* Kiosco: el tablero de cocina se lee, no se toca, y el cierre por inactividad
     lo apagaba a media jornada junto con la auto-impresión. Solo para el rol
     `scanner` (cuenta compartida de kiosco); el ADC entra aquí a verificar y su
     sesión debe seguir cerrando normal. */
  useKeepAlive(session?.role === 'cocina')

  /* El cargo de facturación lo decide quien factura: el ADC. El kiosco lo VE
     —va en el ticket— pero no lo cambia. El guard real está en el servidor
     (PUT /comandas/:id/service); esto solo evita ofrecer lo que se va a negar. */
  const puedeFacturar = can(session, F.REPORTES)

  /* Config de la unidad: formato de ticket, modo de impresión y catálogo de
     facturación. ⚠️ `printMode` se queda en null hasta saberlo — con el default
     'thermal' una unidad de etiquetas veía el aviso de QZ que no le toca, y si
     la config no cargaba se quedaba con él para siempre. */
  const { unidad, error: configError } = useUnidad(clientId)
  /* En una dual simple solo ciertos roles ven el precio del cargo (utils/precios.js). Mientras la
     unidad no llega (null) se oculta, salvo a los roles que siempre lo ven. Solo es lo que se
     DIBUJA: `guardarCargos` sigue mandando el precio al servidor. */
  const verPrecio = muestraPrecio({ rol: session?.role, ocultaPrecio: ocultaPrecioDeUnidad(unidad) })
  const ticketTemplate = unidad?.ticketTemplate ?? 'auto'
  const printMode      = unidad?.modoImpresion ?? null
  const services       = unidad?.servicios ?? []

  const [comandas, setComandas] = useState([])     // del día visto, más reciente primero
  const [selDate, setSelDate]   = useState(todayStr())
  const esHoy = selDate === todayStr()
  const [wsStatus, setWsStatus] = useState('connecting')
  const [qzStatus, setQzStatus] = useState('disconnected')
  /* Modo de impresión de ESTA unidad: 'thermal' (ticket 80mm por QZ Tray) o
     'label' (hoja 3×5 en impresora normal, ej. Demo Company C). Con etiquetas, QZ
     Tray no interviene: ni se conecta, ni se avisa que falta. */
  const usaTermica = printMode === 'thermal'
  const [autoPrint, setAutoPrint] = useState(true)
  const printedRef = useRef(new Set())             // ids ya impresos (evita doble impresión)
  const autoRef    = useRef(autoPrint)
  useEffect(() => { autoRef.current = autoPrint }, [autoPrint])

  // Ref para que el handler del WS (capturado una vez) lea siempre el último formato
  const templateRef = useRef('auto')
  useEffect(() => { templateRef.current = ticketTemplate }, [ticketTemplate])

  /* Cargos de facturación: una comanda puede tener VARIOS. La doble charola es
     dos veces el MISMO servicio (2 × Dieta Especial), por eso hay cantidad y no
     solo varias líneas. Se manda el juego completo — el servidor reemplaza. */
  const guardarCargos = async (c, charges) => {
    setComandas(prev => prev.map(x => x.id === c.id ? { ...x, charges } : x))
    try { await api.put(`/comandas/${c.id}/service`, { client_id: clientId, charges }) } catch {}
  }
  const agregarCargo = (c, name) => {
    const s = services.find(x => x.name === name)
    if (!s) return
    const actuales = c.charges || []
    if (actuales.some(x => x.service_name === s.name)) return   // ya está: se ajusta con la cantidad
    /* Cantidad propuesta para el PRIMER cargo, siempre editable:
       · Colación → su cantidad (16 colaciones son 16 servicios, no uno).
       · Doble charola → 2, que son dos charolas completas.
       🚨 Sin lo primero, asignar a mano el cargo de una colación de 15 la
       facturaba como 1 — pasó con una capturada antes del cargo automático. */
    const qty = actuales.length ? 1 : (Number(c.bulk_qty) || (c.double_tray ? 2 : 1))
    guardarCargos(c, [...actuales, { service_name: s.name, service_price: Number(s.price) || 0, qty }])
  }
  const cambiarQty = (c, name, qty) =>
    guardarCargos(c, (c.charges || []).map(x =>
      x.service_name === name ? { ...x, qty: Math.max(1, Number(qty) || 1) } : x))
  const quitarCargo = (c, name) =>
    guardarCargos(c, (c.charges || []).filter(x => x.service_name !== name))
  const totalCargos = (c) =>
    (c.charges || []).reduce((s, x) => s + (Number(x.service_price) || 0) * (Number(x.qty) || 1), 0)

  // Turno (horario) visible + selección para impresión de etiquetas (impresora normal)
  const [mealFilter, setMealFilter] = useState('all')
  const [selected, setSelected]     = useState(() => new Set())
  // La pestaña "colacion" junta matutina y vespertina: cocina las prepara igual.
  // Con comandas de PISO, las charolas de un mismo piso salen juntas (por turno);
  // sin ellas el orden de llegada no se toca (Demo Company C).
  const visible = ordenarComandas(comandas.filter(c =>
    mealFilter === 'all' ||
    (mealFilter === 'colacion' ? String(c.meal || '').startsWith('colacion') : c.meal === mealFilter)))
  const toggleSel = (id) => setSelected(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
  const allVisibleSelected = visible.length > 0 && visible.every(c => selected.has(c.id))
  const toggleAllVisible = () => setSelected(prev => {
    const n = new Set(prev)
    if (allVisibleSelected) visible.forEach(c => n.delete(c.id)); else visible.forEach(c => n.add(c.id))
    return n
  })
  const printSelected = async () => {
    // Las etiquetas salen por piso: las del mismo piso quedan juntas en la hoja.
    const chosen = ordenarComandas(comandas.filter(c => selected.has(c.id)))
    if (!chosen.length) return
    printLabels(chosen, session?.client_name)   // impresora normal (hoja 3×5), no térmica
    try {
      await api.post('/comandas/mark-printed', { client_id: clientId, ids: chosen.map(c => c.id) })
      setSelected(new Set())
      loadComandas()
    } catch {}
  }

  const printOne = (c) => {
    printComandaTicket({
      clientName: session?.client_name,
      bedNumber: c.bed_number,
      dietName: c.diet_name,
      meal: c.meal,
      comments: c.comments,
      serviceDate: String(c.service_date).slice(0, 10),
      orderId: c.id,
      createdBy: c.created_by_name,
      timestamp: Date.now(),
      logoUrl: window.location.origin + '/logo-horizontal.png',
      // Formato de ticket de la unidad ('auto'/'bed'/'patient')
      ticketTemplate: templateRef.current,
      // Campos del modo detallado (Demo Company C); en simple quedan vacíos
      patientName: c.patient_name,
      department: c.department,
      consistency: c.consistency,
      doublePortion: c.double_portion,
      doubleTray: c.double_tray,
    }, { silent: true }).catch(() => {})
    printedRef.current.add(c.id)
  }

  // Recarga las comandas del día. Se llama al montar, al RECONECTAR el WS, cada
  // 60s (respaldo) y con el botón manual → así nunca se pierden aunque Cocina
  // estuviera cerrada o sin conexión. `syncing` para el indicador "al corriente".
  const [lastSync, setLastSync] = useState(null)
  const [syncing, setSyncing]   = useState(false)
  const loadComandas = () => {
    if (!clientId) return
    setSyncing(true)
    // sin_foraneos: los vales de foráneos no se preparan ni se imprimen en Cocina (se cobran por comedor).
    return api.get('/comandas', { params: { client_id: clientId, date: selDate, sin_foraneos: 1 } })
      .then(r => { setComandas(r.data); r.data.forEach(c => printedRef.current.add(c.id)); setLastSync(new Date()) })
      .catch(() => {})
      .finally(() => setSyncing(false))
  }
  const loadRef = useRef(loadComandas)
  useEffect(() => { loadRef.current = loadComandas })
  // Cambiar de día recarga; el WS y el respaldo de 60s siguen usando loadRef.
  useEffect(() => { if (clientId) loadComandas() }, [selDate])
  // El WS se monta una vez (solo depende de clientId): sin este ref leería el
  // día que había al conectarse.
  const dateRef = useRef(selDate)
  useEffect(() => { dateRef.current = selDate }, [selDate])

  useEffect(() => { if (clientId) loadComandas() }, [clientId])

  // En cocinas de etiqueta no hay auto-impresión: las etiquetas se mandan por
  // turno desde los tabs, no una por una al llegar.
  useEffect(() => { if (printMode === 'label') setAutoPrint(false) }, [printMode])

  // Respaldo: recarga cada 60s por si el WS se cayó sin avisar
  useEffect(() => {
    if (!clientId) return
    const id = setInterval(() => loadRef.current(), 60000)
    return () => clearInterval(id)
  }, [clientId])

  // Estado de QZ Tray — solo en cocinas de ticket térmico
  useEffect(() => {
    if (!usaTermica) return
    const unsub = onQZStatusChange((status) => {
      setQzStatus(status === 'connected' || status === 'printed' ? 'connected'
        : status === 'unavailable' || status === 'disconnected' || status === 'print-error' ? 'disconnected'
        : status)
    })
    qzConnect().catch(() => {})
    return unsub
  }, [usaTermica])

  // WebSocket: comandas nuevas → al feed + auto-imprime
  useEffect(() => {
    let ws, timer
    const connect = () => {
      ws = new WebSocket(getWsUrl())
      ws.onopen  = () => { autenticarWs(ws); setWsStatus('connected'); loadRef.current() }  // backfill al (re)conectar
      ws.onclose = () => { setWsStatus('disconnected'); timer = setTimeout(connect, 3000) }
      ws.onerror = () => {}
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data)
          if (msg.type !== 'comanda') return
          const c = msg.data
          if (!c || c.client_id !== clientId) return        // solo mi unidad
          // Los vales de foráneos no llegan a Cocina: ni a la lista ni a la auto-impresión.
          if (c.bulk_concept === CONCEPTO_FORANEOS) return
          // Solo entra al feed si es del día que se está viendo; si no, aparecería
          // una comanda de hoy mientras se revisa mañana.
          if (String(c.service_date).slice(0, 10) === dateRef.current)
            setComandas(prev => prev.some(x => x.id === c.id) ? prev : [c, ...prev])
          // La impresión NO depende del día visto: es la máquina de tickets.
          if (autoRef.current && !printedRef.current.has(c.id)) printOne(c)
        } catch {}
      }
    }
    connect()
    return () => { clearTimeout(timer); ws?.close() }
  }, [clientId])

  const dot = { connected: 'bg-green-400', disconnected: 'bg-red-400 animate-pulse', connecting: 'bg-yellow-400 animate-pulse' }

  return (
    /* Altura = viewport − barra superior (3.5rem) − relleno de <main> (3rem): el scroll lo tiene la lista de
       tarjetas, no la página (el encabezado y los turnos quedan fijos). Si cambian esas medidas en AppLayout, se
       ajusta aquí (igual que Usuarios, Historial y Dietas). */
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="flex items-start justify-between mb-5 flex-wrap gap-3 shrink-0">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">🍳 Cocina</h1>
          <p className="text-sm text-gray-400 mt-0.5">
            🏥 {session?.client_name} · comandas del día
          </p>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5">
            <input type="date" value={selDate} onChange={e => setSelDate(e.target.value || todayStr())}
              className="border rounded-lg px-2 py-1.5 text-sm" title="Ver otro día"/>
            {!esHoy && (
              <button onClick={() => setSelDate(todayStr())}
                className="text-xs text-primary hover:underline">Volver a hoy</button>
            )}
          </div>
          <span className="flex items-center gap-1.5 text-xs text-gray-500">
            <span className={`w-2 h-2 rounded-full ${dot[wsStatus] || 'bg-gray-300'}`}/>
            {wsStatus === 'connected'
              ? <>Al corriente{lastSync ? ` · ${fmtHora(lastSync)}` : ''}</>
              : 'Sin conexión — recarga para ponerte al día'}
          </span>
          <button onClick={loadComandas} disabled={syncing}
            className="flex items-center gap-1.5 text-xs border rounded-lg px-3 py-1.5 text-gray-600 hover:bg-gray-50 disabled:opacity-50">
            {syncing ? '⏳' : '🔄'} Actualizar
          </button>
          {usaTermica && (
            <span className="flex items-center gap-1.5 text-xs text-gray-500">
              <span className={`w-2 h-2 rounded-full ${dot[qzStatus] || 'bg-gray-300'}`}/> Impresora {qzStatus === 'connected' ? 'lista' : 'no detectada'}
            </span>
          )}
          <PrinterSelect />
          {usaTermica && (
          <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none border rounded-lg px-3 py-1.5">
            <input type="checkbox" checked={autoPrint} onChange={e => setAutoPrint(e.target.checked)} className="accent-primary"/>
            Auto-imprimir
          </label>
          )}
        </div>
      </div>

      {usaTermica && qzStatus !== 'connected' && (
        <div className="mb-4 shrink-0 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-sm text-amber-800">
          ⚠️ No se detecta QZ Tray / impresora en esta máquina. Esta pantalla debe abrirse en la PC de la cocina conectada a la impresora de tickets, con QZ Tray corriendo.
        </div>
      )}

      {/* Tabs de turno + imprimir etiquetas seleccionadas (impresora normal, hoja 3×5) */}
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap shrink-0">
        <div className="flex items-center gap-1 flex-wrap">
          {MEAL_TABS.map(([key, label]) => {
            const n = key === 'all' ? comandas.length : comandas.filter(c => c.meal === key).length
            return (
              <button key={key} onClick={() => setMealFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors ${mealFilter === key ? 'bg-primary text-white border-primary' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}>
                {label}{n > 0 ? ` (${n})` : ''}
              </button>
            )
          })}
        </div>
        <div className="flex items-center gap-2">
          <button onClick={toggleAllVisible} disabled={visible.length === 0}
            className="text-xs border rounded-lg px-3 py-1.5 text-gray-600 hover:bg-gray-50 disabled:opacity-40">
            {allVisibleSelected ? 'Quitar selección' : 'Seleccionar turno'}
          </button>
          <button onClick={printSelected} disabled={selected.size === 0}
            className="bg-navy-900 text-white px-3 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40">
            🏷️ Imprimir seleccionadas ({selected.size})
          </button>
        </div>
      </div>

      {configError && (
        <div className="mb-4 shrink-0 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm">
          ⚠️ {configError}
        </div>
      )}

      {/* Sin esto, un turno vacío de otro día se lee como "no hay comandas hoy" */}
      {!esHoy && (
        <div className="mb-4 shrink-0 bg-amber-50 border border-amber-200 text-amber-800 px-4 py-2 rounded-lg text-sm">
          📅 Estás viendo el <strong>{fmtDia(selDate)}</strong>, no hoy. Las comandas que
          lleguen para hoy se siguen imprimiendo, pero no aparecen en esta lista.
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-auto -mx-1 px-1 pb-1">
      {comandas.length === 0 ? (
        <div className="bg-white rounded-xl shadow text-center py-16 text-gray-400">
          {esHoy ? 'Esperando comandas… las nuevas se imprimirán solas.'
                 : `Sin comandas capturadas para el ${fmtDia(selDate)}.`}
        </div>
      ) : visible.length === 0 ? (
        <div className="bg-white rounded-xl shadow text-center py-12 text-gray-400">
          Sin comandas de este turno.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visible.map(c => (
            /* Franja izquierda = estado de impresión: verde ya salió, ámbar
               pendiente. El color va en el borde y no en el fondo para que no
               compita con la selección. */
            <div key={c.id} className={`bg-white rounded-xl shadow border p-4 border-l-4
              ${c.label_printed_at ? 'border-l-green-400' : 'border-l-amber-400'}
              ${selected.has(c.id) ? 'border-primary ring-1 ring-primary' : 'border-gray-100'}`}>
              <div className="flex items-start justify-between mb-2">
                <div>
                  <div className="text-xs text-gray-400 uppercase tracking-wide">{MEAL_LABEL[c.meal] || c.meal}</div>
                  {/* La identidad la resuelve `nombreComensal`, no la pantalla:
                      una colación es una CANTIDAD por área, no un paciente. */}
                  {c.bulk_qty ? (
                    <>
                      <div className="text-2xl font-bold text-navy-900 leading-tight">
                        {nombreComensal(c)}
                      </div>
                      <div className="text-xs text-gray-500 mt-0.5">{ubicacionComensal(c) || '—'}</div>
                    </>
                  ) : c.patient_name ? (
                    <>
                      <div className="text-2xl font-bold text-navy-900 leading-tight">{c.patient_name}</div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {ubicacionComensal(c) || '—'}
                      </div>
                    </>
                  ) : (
                    <div className="text-2xl font-bold text-navy-900">{nombreComensal(c)}</div>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1">
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggleSel(c.id)}
                    className="accent-primary w-4 h-4 cursor-pointer" title="Seleccionar para imprimir"/>
                  <span className="text-xs font-mono text-gray-400">#{c.id}</span>
                  {c.vale_folio && (
                    <span className="text-[11px] font-mono font-semibold text-gray-600" title="Folio del vale">{c.vale_folio}</span>
                  )}
                  {c.label_printed_at ? (
                    <span className="text-[11px] text-green-600 whitespace-nowrap"
                      title={`Impresa ${fmtHora(c.label_printed_at)}`}>
                      ✓ {fmtHora(c.label_printed_at)}
                    </span>
                  ) : (
                    <span className="text-[11px] text-amber-600 whitespace-nowrap">Sin imprimir</span>
                  )}
                </div>
              </div>
              <div className="text-sm font-medium text-gray-700">{c.diet_name}</div>
              {/* Boolean() a fuerza: con `x && <jsx>`, un 0 se RENDERIZA como "0"
                  (las dobles son 0/1, no true/false). Salía tras cada dieta. */}
              {Boolean(c.consistency || c.double_portion || c.double_tray) && (
                <div className="text-xs text-gray-500 mt-1">
                  {c.consistency ? <span>Consistencia: {c.consistency}</span> : null}
                  {Boolean(c.double_portion || c.double_tray) && (
                    <span className="ml-2">Doble: {fmtDoble(c.double_portion, c.double_tray)}</span>
                  )}
                </div>
              )}
              {c.comments && (
                /* Sin fondo ni emoji (el 📝 parecía un botón de editar): letra negra y la
                   etiqueta COMENTARIO: en negrita. */
                <div className="mt-2 text-xs text-black break-words">
                  <span className="font-bold">COMENTARIO:</span> {c.comments}
                </div>
              )}
              {services.length > 0 && (
                <div className="mt-2">
                  <div className="flex items-baseline justify-between mb-1">
                    <label className="text-[11px] text-gray-500">Facturación</label>
                    {verPrecio && (c.charges?.length > 0) && (
                      <span className="text-[11px] font-semibold text-gray-700">
                        Total ${totalCargos(c).toFixed(2)}
                      </span>
                    )}
                  </div>

                  {/* Cargos ya asignados, con su cantidad */}
                  {(c.charges || []).map(x => (
                    <div key={x.service_name} className="flex items-center gap-1.5 mb-1">
                      <span className="flex-1 text-xs text-gray-700 truncate" title={x.service_name}>
                        {x.service_name}
                      </span>
                      {verPrecio && <span className="text-[11px] text-gray-400">${Number(x.service_price).toFixed(2)}</span>}
                      {puedeFacturar ? (
                        <>
                          <input type="number" min="1" value={x.qty}
                            onChange={e => cambiarQty(c, x.service_name, e.target.value)}
                            title="Cantidad (doble charola = 2)"
                            className="w-12 border rounded px-1 py-0.5 text-xs text-center"/>
                          <button onClick={() => quitarCargo(c, x.service_name)}
                            title="Quitar" className="text-danger text-xs px-1 hover:underline">✕</button>
                        </>
                      ) : (
                        <span className="text-[11px] text-gray-500 w-12 text-center">×{x.qty}</span>
                      )}
                    </div>
                  ))}

                  {puedeFacturar ? (
                    <select value="" onChange={e => { agregarCargo(c, e.target.value); e.target.value = '' }}
                      className={`w-full border rounded-lg px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-primary
                        ${c.charges?.length ? 'border-gray-200' : 'border-amber-300 bg-amber-50'}`}>
                      <option value="">
                        {c.charges?.length ? '+ Agregar otro cargo' : '— Sin asignar —'}
                      </option>
                      {services
                        .filter(s => !(c.charges || []).some(x => x.service_name === s.name))
                        .map(s => <option key={s.name} value={s.name}>{verPrecio ? `${s.name} — $${Number(s.price).toFixed(2)}` : s.name}</option>)}
                    </select>
                  ) : !c.charges?.length && (
                    /* Se dice que está sin asignar en vez de no mostrar nada: en
                       silencio parecería que la comanda ya quedó facturada. */
                    <p className="text-[11px] text-amber-600">— Sin asignar — lo define el ADC</p>
                  )}

                  {/* double_tray es 0/1 de SQL: sin Boolean(), un 0 se renderiza
                      como "0" debajo del selector. */}
                  {Boolean(c.double_tray) && !c.charges?.length && (
                    <p className="text-[11px] text-amber-600 mt-0.5">
                      🍽️ Doble charola: se propondrá cantidad 2 del primer servicio.
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between mt-3 pt-2 border-t">
                <span className="text-xs text-gray-400">{c.created_by_name || '—'} · {c.created_at ? fmtHora(c.created_at) : ''}</span>
                <button onClick={() => printOne(c)} className="text-primary hover:underline text-xs">🖨️ Reimprimir</button>
              </div>
            </div>
          ))}
        </div>
      )}
      </div>
    </div>
  )
}
