// Historial de comandas enviadas (hospital): consulta por rango de fechas.
// Ver CLAUDE.md → Historial de comandas.
import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { useAuth, can, F } from '../context/AuthContext'
import ClientSearchSelect from '../components/ClientSearchSelect'
import HistorialRecepciones from '../components/HistorialRecepciones'
import { RANGOS } from '../utils/rangos'
import { nombreComensal, columnaIdentidad } from '../utils/formato'
import Pestanas from '../components/Pestanas'
import { M, tiene } from '../context/modulos'

const MEALS = [
  { id: 'desayuno', label: 'Desayuno' },
  { id: 'comida',   label: 'Comida' },
  { id: 'cena',     label: 'Cena' },
]

// De dónde nació: revisión del censo, tecleada a mano, o vale con papel firmado.
const ORIGENES = [
  { id: 'censo',  label: 'Del censo', clase: 'bg-green-100 text-green-700' },
  { id: 'manual', label: 'Manual',    clase: 'bg-gray-100 text-gray-600' },
  { id: 'vale',   label: 'Vale',      clase: 'bg-amber-100 text-amber-700' },
]
const origenDe = c =>
  c.vale_authorized_by ? 'vale' : (c.confirmed_at ? 'censo' : 'manual')


const fmtFecha = v => {
  const s = String(v ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '—'
  return new Date(s + 'T00:00:00')
    .toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: '2-digit' })
}
const VACIO = { rows: [], page: 1, pages: 1, total: 0, pageSize: 100, from: '', to: '' }

/* Pestañas y no una pantalla aparte: las recepciones son otra tabla pero la
   misma pregunta —"¿qué pasó en estos días?"—. Solo con el feature `recepcion`,
   así no cambia quién ve qué. */
function PestanasHistorial({ tab, setTab, verRecepciones }) {
  if (!verRecepciones) return null
  return (
    <Pestanas activa={tab} onCambio={setTab} opciones={[
      { id: 'comandas',    label: '📋 Comandas' },
      { id: 'recepciones', label: '✍️ Recepciones' },
    ]} />
  )
}

export default function HistorialComandas() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const emp = useEmpresaDePantalla()   // elegir empresa ≠ ser administrador
  const verRecepciones = can(session, F.RECEPCION)
  const [tab, setTab] = useState('comandas')

  /* Una cuenta de empresas asignadas puede estar parada en una unidad que no es hospital: se le
     ofrecen todas las suyas para que el selector siempre contenga la empresa en curso. */
  const { clients } = useClients({ tipo: emp.esConsulta ? undefined : 'hospital', habilitado: emp.puedeElegir })
  const [data,    setData]    = useState(VACIO)
  const [loading, setLoading] = useState(false)
  const [error,   setError]   = useState('')
  const [page,    setPage]    = useState(1)
  const [filters, setFilters] = useState({
    client_id: emp.inicial,
    from: '', to: '', meal: '', source: '', tipo: '', q: '',
  })

  /* El selector «Tipo» (Hospital / Foráneos) solo existe en una unidad dual: los vales de foráneos se
     cobran por comedor y solo se registran ahí. Para el operador la unidad sale de la lista; para el resto,
     de la sesión. */
  const tipoDeUnidad = emp.puedeElegir ? clients.find(c => String(c.id) === String(filters.client_id))?.type : session?.client_type
  const esDual = tiene(tipoDeUnidad, M.COMEDOR) && tiene(tipoDeUnidad, M.HOSPITAL)

  const setF = (k, v) => setFilters(f => ({ ...f, [k]: v }))
  const sinCliente = isSuperAdmin && !filters.client_id

  // `extra`: setFilters es asíncrono, así que un rango rápido consultaría con
  // las fechas anteriores si no se pasan aparte.
  const load = async (p = 1, extra = {}) => {
    if (sinCliente) { setData(VACIO); return }
    setLoading(true); setError('')
    try {
      const { data } = await api.get('/comandas/history', { params: { ...filters, tipo: esDual ? filters.tipo : '', ...extra, page: p } })
      setData({ ...VACIO, ...data })
      setPage(data.page || 1)
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo cargar el historial')
    } finally { setLoading(false) }
  }

  // Al cambiar de unidad se recarga solo; los demás filtros esperan a "Buscar"
  useEffect(() => { load(1) }, [filters.client_id])

  // Aplica y busca de inmediato: esperar a "Buscar" se sentiría roto.
  const aplicarRango = (r) => {
    const rango = r.calc()
    setFilters(f => ({ ...f, ...rango }))
    load(1, rango)
  }

  const desde = (data.page - 1) * data.pageSize + 1
  const hasta = Math.min(data.page * data.pageSize, data.total)

  if (tab === 'recepciones') return (
    /* Ocupa el alto de <main>: el bloque de arriba queda fijo y solo la tabla se desplaza. */
    <div className="flex flex-col h-full min-h-[24rem]">
      <div className="shrink-0 mb-3">
        <h1 className="text-2xl font-bold text-gray-800 mb-1">Historial</h1>
        <PestanasHistorial tab={tab} setTab={setTab} verRecepciones={verRecepciones} />
      </div>
      {/* El selector de unidad vive DENTRO de la tarjeta de filtros, como en Comandas. La unidad se elegía solo
          en la pestaña Comandas: tras recargar directo en Recepciones no había ninguna y el grid salía vacío. */}
      <HistorialRecepciones clientId={filters.client_id}
        selector={emp.puedeElegir ? (
          <>
            <label className="text-xs text-gray-600 block mb-0.5">{emp.esConsulta ? 'Unidad' : 'Unidad hospital'}</label>
            <ClientSearchSelect clients={clients} value={filters.client_id}
              onChange={c => emp.cambiar(c, x => setF('client_id', x ? String(x.id) : ''))}
              placeholder="— Seleccionar —" allowClear={isSuperAdmin} />
          </>
        ) : null} />
    </div>
  )

  return (
    /* Ocupa el alto de <main> (el scroll de la app vive ahí, ver AppLayout): lo de arriba no se encoge y la
       tabla se queda con TODO el resto, con su propio scroll. */
    <div className="flex flex-col h-full min-h-[24rem]">
      <h1 className="text-2xl font-bold text-gray-800 mb-1">Historial</h1>
      <PestanasHistorial tab={tab} setTab={setTab} verRecepciones={verRecepciones} />
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 mb-3">
        <p className="text-sm text-gray-500">
          Comandas enviadas por rango de fechas. Sin fechas se muestra el mes en curso.
        </p>
        {/* Conteo del RANGO COMPLETO (no de la página), en una sola línea junto a la descripción */}
        {!sinCliente && (
          <div className="bg-white rounded-lg shadow px-4 py-1.5 flex items-baseline gap-3">
            <span className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">Comandas del período</span>
            <span className="text-xl font-bold text-navy-900">{data.total.toLocaleString('es-MX')}</span>
            {data.from && <span className="text-xs text-gray-400">{fmtFecha(data.from)} — {fmtFecha(data.to)}</span>}
          </div>
        )}
      </div>

      {/* Filtros: fila 1 = selectores; fila 2 = buscador a la izquierda y rangos rápidos a la derecha */}
      <div className="bg-white rounded-xl shadow p-4 mb-3 shrink-0">
        <div className="flex flex-wrap gap-3 items-end">
          {emp.puedeElegir ? (
            <div className="w-52">
              <label className="text-xs text-gray-600 block mb-0.5">{emp.esConsulta ? 'Unidad' : 'Unidad hospital'}</label>
              <ClientSearchSelect clients={clients} value={filters.client_id}
                onChange={c => emp.cambiar(c, x => setF('client_id', x ? String(x.id) : ''))}
                placeholder="— Seleccionar —" allowClear={isSuperAdmin} />
            </div>
          ) : (
            <div className="w-52">
              <label className="text-xs text-gray-600 block mb-0.5">Unidad</label>
              <input value={session?.client_name || ''} readOnly
                className="w-full border rounded px-2 py-1.5 text-sm bg-gray-50 text-gray-500 cursor-not-allowed"/>
            </div>
          )}
          <div>
            <label className="text-xs text-gray-600 block">Desde</label>
            <input type="date" value={filters.from} onChange={e => setF('from', e.target.value)}
              className="border rounded px-2 py-1 text-sm mt-0.5"/>
          </div>
          <div>
            <label className="text-xs text-gray-600 block">Hasta</label>
            <input type="date" value={filters.to} onChange={e => setF('to', e.target.value)}
              className="border rounded px-2 py-1 text-sm mt-0.5"/>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Servicio</label>
            <select value={filters.meal} onChange={e => setF('meal', e.target.value)}
              className="border rounded px-2 py-1.5 text-sm">
              <option value="">Todos</option>
              {MEALS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Origen</label>
            <select value={filters.source} onChange={e => setF('source', e.target.value)}
              className="border rounded px-2 py-1.5 text-sm">
              <option value="">Todos</option>
              {ORIGENES.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
          {esDual && (
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Tipo</label>
              <select value={filters.tipo} onChange={e => setF('tipo', e.target.value)}
                className="border rounded px-2 py-1.5 text-sm">
                <option value="">Todos</option>
                <option value="sin_foraneos">Hospital</option>
                <option value="foraneos">Foráneos</option>
              </select>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 mt-3">
          {/* Buscador con su botón, a la izquierda */}
          <div className="flex items-center gap-2 min-w-[18rem] flex-1 max-w-xl">
            <input value={filters.q} onChange={e => setF('q', e.target.value)}
              onKeyDown={e => e.key === 'Enter' && load(1)}
              placeholder="Buscar: paciente, área, dieta, piso o vale"
              className="w-full border rounded px-2 py-1.5 text-sm"/>
            <button onClick={() => load(1)} disabled={loading || sinCliente}
              className="bg-primary text-white px-4 py-1.5 rounded text-sm disabled:opacity-50 shrink-0">
              {loading ? 'Buscando...' : 'Buscar'}
            </button>
          </div>

          {/* Rangos rápidos, a la derecha */}
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {RANGOS.map(r => (
              <button key={r.id} onClick={() => aplicarRango(r)} disabled={loading || sinCliente}
                className="text-xs px-2.5 py-1 rounded-full border border-gray-200 text-gray-600
                           hover:bg-primary/10 hover:border-primary/30 disabled:opacity-50">
                {r.label}
              </button>
            ))}
            <button onClick={() => { setFilters(f => ({ ...f, from: '', to: '' })) }}
              disabled={loading || sinCliente}
              className="text-xs px-2.5 py-1 rounded-full text-gray-400 hover:text-gray-600 disabled:opacity-50">
              Limpiar fechas
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-2 rounded-lg text-sm">{error}</div>
      )}

      {sinCliente ? (
        <div className="text-center py-16 text-gray-400">Selecciona una unidad hospital</div>
      ) : (
        <div className="flex flex-col flex-1 min-h-0">
          <div className="bg-white rounded-xl shadow overflow-hidden flex flex-col flex-1 min-h-0">
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full text-sm">
                <thead className="border-b">
                  <tr>{['Fecha','Servicio',columnaIdentidad(data.rows),'Área','Dieta','Consistencia','Origen','Capturó']
                    .map(h => <th key={h} className="sticky top-0 z-10 bg-gray-50 text-left px-3 py-3 text-xs font-semibold text-gray-500 uppercase whitespace-nowrap">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map(c => {
                    const o = ORIGENES.find(x => x.id === origenDe(c))
                    return (
                      <tr key={c.id} className="border-b hover:bg-gray-50 align-top">
                        <td className="px-3 py-2 text-xs text-gray-500 whitespace-nowrap">{fmtFecha(c.service_date)}</td>
                        <td className="px-3 py-2 text-xs capitalize">{c.meal}</td>
                        <td className="px-3 py-2 text-xs">
                          {nombreComensal(c)}
                          {/* Etiquetado, no "×2": pegado al nombre se leía como
                              un error de captura, no como doble charola. */}
                          {c.double_tray ? (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 whitespace-nowrap">
                              Doble charola
                            </span>
                          ) : null}
                          {c.comments && (
                            <div className="text-black break-words mt-0.5">
                              <span className="font-bold">COMENTARIO:</span> {c.comments}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs">{c.department || '—'}</td>
                        <td className="px-3 py-2 text-xs">{c.diet_name || '—'}</td>
                        <td className="px-3 py-2 text-xs">{c.consistency || '—'}</td>
                        <td className="px-3 py-2">
                          <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${o.clase}`}>{o.label}</span>
                          {c.vale_authorized_by && (
                            <div className="text-xs text-gray-400 mt-0.5">
                              Autorizó: {c.vale_authorized_by}
                              {c.vale_folio && <span className="block font-mono font-semibold text-gray-600">{c.vale_folio}</span>}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-500">{c.created_by_name || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {loading && <p className="text-center text-gray-400 py-8 text-sm">Cargando...</p>}
            {!loading && data.rows.length === 0 && (
              <p className="text-center text-gray-400 py-8">Sin comandas en este período</p>
            )}

            {/* Paginación */}
            {data.total > 0 && (
              <div className="flex items-center justify-between border-t px-4 py-3 text-sm shrink-0">
                <span className="text-gray-500 text-xs">
                  {desde.toLocaleString('es-MX')}–{hasta.toLocaleString('es-MX')} de {data.total.toLocaleString('es-MX')}
                </span>
                <div className="flex items-center gap-2">
                  <button onClick={() => load(page - 1)} disabled={loading || page <= 1}
                    className="px-3 py-1 rounded border text-xs disabled:opacity-40 hover:bg-gray-50">
                    ← Anterior
                  </button>
                  <span className="text-xs text-gray-500">Página {data.page} de {data.pages}</span>
                  <button onClick={() => load(page + 1)} disabled={loading || page >= data.pages}
                    className="px-3 py-1 rounded border text-xs disabled:opacity-40 hover:bg-gray-50">
                    Siguiente →
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
