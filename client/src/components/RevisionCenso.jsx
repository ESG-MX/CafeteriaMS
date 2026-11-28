// REVISIÓN DEL CENSO — convierte el padrón en comandas del servicio.
// Un renglón por paciente activo, con dieta y consistencia precargadas de su
// última comanda; el capturista corrige lo que cambió y confirma.
// ⚠️ La propuesta no es comanda hasta que alguien la confirma: nada se guarda
// solo, el botón exige selección explícita.
import { useState, useEffect, useMemo, Fragment } from 'react'
import api from '../api'
import { COMANDA_PROFILES } from '../config/comandaProfiles'

const CONSISTENCIAS =
  COMANDA_PROFILES.detailed.fields.find(f => f.key === 'consistency')?.options || []
// Las mismas opciones de doble porción del formulario individual, para que la
// revisión y la captura no acaben con catálogos distintos.
const DOBLES =
  COMANDA_PROFILES.detailed.fields.find(f => f.key === 'double')?.options || []

const SIN_AREA = '— Sin área —'
const cellCls = 'border rounded px-2 py-1 text-xs w-full focus:outline-none focus:ring-1 focus:ring-primary'

export default function RevisionCenso({ clientId, diets, meal, serviceDate, mealLabel, onConfirmado, onTurnoCompleto }) {
  const [propuestas, setPropuestas] = useState([])
  const [yaHechas, setYaHechas]     = useState([])   // comandas existentes de ese día
  const [filas, setFilas]           = useState({})   // patient_id → { diet_id, consistency, double_tray, sel }
  const [areaSel, setAreaSel]       = useState('')
  const [busca, setBusca]           = useState('')
  const [ocultarHechas, setOcultarHechas] = useState(true)
  const [cargando, setCargando]     = useState(true)
  const [guardando, setGuardando]   = useState(false)
  const [resultado, setResultado]   = useState(null)

  const cargar = async () => {
    if (!clientId || !serviceDate) return
    setCargando(true)
    try {
      const [props, coms] = await Promise.all([
        // `meal` excluye a quien se da de baja ese día ANTES de este servicio
        api.get('/patients/proposals', { params: { client_id: clientId, date: serviceDate, meal } }),
        api.get('/comandas',           { params: { client_id: clientId, date: serviceDate } }),
      ])
      setPropuestas(props.data)
      setYaHechas(coms.data)
      // Se siembra el estado editable con lo precargado. Nada queda seleccionado
      // de entrada: confirmar tiene que ser un acto deliberado.
      setFilas(Object.fromEntries(props.data.map(p => [p.patient_id, {
        diet_id: p.diet_id ? String(p.diet_id) : '',
        consistency: p.consistency || '',
        double_portion: [],   // proteína / carbohidratos / postre / fruta
        double_tray: false,
        comments: '',
        notas: false,         // solo UI: si la fila tiene la caja de notas abierta
        sel: false,
      }])))
    } catch { setPropuestas([]); setYaHechas([]) }
    finally { setCargando(false) }
  }
  useEffect(() => { cargar() }, [clientId, serviceDate])

  // Pacientes que YA tienen comanda de este servicio: no se vuelven a proponer.
  // Se cruza por patient_id, que es lo que liga la comanda al padrón.
  const hechos = useMemo(() => new Set(
    yaHechas.filter(c => c.meal === meal && c.patient_id).map(c => String(c.patient_id))
  ), [yaHechas, meal])

  const areas = useMemo(() => [...propuestas.reduce((m, p) => {
    const a = p.department || SIN_AREA
    return m.set(a, (m.get(a) || 0) + 1)
  }, new Map())].sort((a, b) => a[0].localeCompare(b[0])), [propuestas])

  const enFiltro = propuestas.filter(p =>
    (!areaSel || (p.department || SIN_AREA) === areaSel) &&
    (!busca.trim() || p.name.toLowerCase().includes(busca.trim().toLowerCase())))

  // Las enviadas se ocultan por default; el contador de arriba siempre dice cuántas
  // hay, para que no se lea como que el paciente salió del padrón.
  const visibles = ocultarHechas ? enFiltro.filter(p => !hechos.has(String(p.patient_id))) : enFiltro
  const pendientes = enFiltro.filter(p => !hechos.has(String(p.patient_id)))

  /* Turno terminado = NINGÚN paciente del padrón sin comanda.
     🚨 Se calcula sobre `propuestas`, no sobre `pendientes`: ese está filtrado
     por área y buscador, y con un filtro puesto el turno parecería completo
     estando a medias. */
  const sinPendientes = propuestas.filter(p => !hechos.has(String(p.patient_id))).length === 0
  const turnoCompleto = !cargando && propuestas.length > 0 && hechos.size > 0 && sinPendientes
  // Dispara solo al pasar a completo. `onTurnoCompleto` queda fuera de las deps
  // a propósito: es una función nueva en cada render y reavisaría sin parar.
  useEffect(() => { if (turnoCompleto) onTurnoCompleto?.() }, [turnoCompleto])
  const setFila = (id, patch) => setFilas(f => ({ ...f, [id]: { ...f[id], ...patch } }))
  const seleccionadas = pendientes.filter(p => filas[p.patient_id]?.sel)
  const todasSel = pendientes.length > 0 && seleccionadas.length === pendientes.length

  const alternarTodas = () => {
    const v = !todasSel
    setFilas(f => {
      const next = { ...f }
      for (const p of pendientes) next[p.patient_id] = { ...next[p.patient_id], sel: v }
      return next
    })
  }

  const confirmar = async () => {
    if (!seleccionadas.length) return
    setGuardando(true); setResultado(null)
    try {
      const rows = seleccionadas.map(p => {
        const f = filas[p.patient_id]
        return {
          patient_id: p.patient_id,
          patient_name: p.name,             // solo para poder nombrarlo si falla
          diet_id: Number(f.diet_id) || null,
          consistency: f.consistency,
          double_portion: f.double_portion,
          double_tray: f.double_tray,
          comments: (f.comments || '').trim(),
          /* Se manda el servicio que se está revisando: sin esto el servidor
             lo derivaría del reloj y adelantarse no tendría efecto. Solo acepta
             servicios hacia adelante, así que no abre la puerta al pasado. */
          meal,
        }
      })
      const { data } = await api.post('/comandas/confirm', { client_id: clientId, rows })
      setResultado(data)
      await cargar()
      onConfirmado?.(data)
    } catch (e) {
      setResultado({ created: 0, errors: [{ name: '', error: e.response?.data?.error || 'Error al confirmar' }] })
    } finally { setGuardando(false) }
  }

  if (cargando) return <div className="text-center text-gray-400 text-sm py-10">Cargando censo…</div>

  if (!propuestas.length) return (
    <div className="text-center text-gray-400 text-sm py-10">
      No hay pacientes internados para {mealLabel}. Da de alta el censo en la pantalla <strong>Censo</strong>.
    </div>
  )

  /* Un solo botón usado ARRIBA y ABAJO de la tabla: con censos de cientos de
     pacientes, llegar al final para confirmar es una bajada larga. Se define una
     vez para que las dos copias no puedan divergir. */
  const botonConfirmar = (
    <button onClick={confirmar} disabled={guardando || !seleccionadas.length}
      className="bg-primary hover:bg-primary-500 text-white px-5 py-2 rounded-lg text-sm font-semibold disabled:opacity-40">
      {guardando ? 'Confirmando…' : `Confirmar ${seleccionadas.length || ''} para ${mealLabel}`}
    </button>
  )

  return (
    <div>
      {/* Filtros: primero el área, luego el nombre — es como se recorre una lista larga */}
      <div className="flex items-end gap-3 flex-wrap mb-3">
        <div>
          <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1">Área</label>
          <select value={areaSel} onChange={e => setAreaSel(e.target.value)}
            className="border rounded-lg px-2 py-1.5 text-sm">
            <option value="">Todas ({propuestas.length})</option>
            {areas.map(([a, n]) => <option key={a} value={a}>{a} ({n})</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-gray-500 uppercase mb-1">Buscar</label>
          <input value={busca} onChange={e => setBusca(e.target.value)} placeholder="Nombre del paciente…"
            className="border rounded-lg px-2 py-1.5 text-sm w-52"/>
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs text-gray-500">
          <span>
            <strong className="text-gray-700">{pendientes.length}</strong> por confirmar
            {hechos.size > 0 && <> · {hechos.size} ya enviadas</>}
          </span>
          {hechos.size > 0 && (
            <label className="flex items-center gap-1.5 cursor-pointer select-none">
              <input type="checkbox" checked={ocultarHechas}
                onChange={e => setOcultarHechas(e.target.checked)}/>
              Ocultar enviadas
            </label>
          )}
        </div>
      </div>

      {/* Copia superior del botón. Se muestra solo cuando hay algo seleccionado:
          siempre visible y deshabilitado sería un botón muerto encabezando la
          pantalla. Abajo sí queda fijo, que es el cierre natural del flujo. */}
      {seleccionadas.length > 0 && (
        <div className="flex items-center justify-end gap-3 mb-3">
          <span className="text-xs text-gray-500">
            {seleccionadas.length} seleccionada{seleccionadas.length === 1 ? '' : 's'}
          </span>
          {botonConfirmar}
        </div>
      )}

      {resultado && (
        <div className="mb-3 text-sm">
          {resultado.created > 0 && (
            <p className="text-green-600">✅ {resultado.created} comandas confirmadas para {mealLabel}</p>
          )}
          {resultado.errors?.length > 0 && (
            <ul className="text-danger text-xs mt-1 space-y-0.5 max-h-32 overflow-auto">
              {resultado.errors.map((e, i) => <li key={i}>{e.name && `${e.name} — `}{e.error}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="overflow-x-auto border border-gray-100 rounded-lg">
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr className="text-left text-[11px] uppercase text-gray-400">
              <th className="py-2 px-2 w-8">
                <input type="checkbox" checked={todasSel} onChange={alternarTodas}
                  disabled={!pendientes.length} title="Seleccionar todas"/>
              </th>
              <th className="py-2 px-2">Paciente</th>
              <th className="py-2 px-2 w-48">Dieta</th>
              <th className="py-2 px-2 w-36">Consistencia</th>
              <th className="py-2 px-2">Doble porción</th>
              <th className="py-2 px-2 w-16 text-center">Notas</th>
            </tr>
          </thead>
          <tbody>
            {visibles.map(p => {
              const hecha = hechos.has(String(p.patient_id))
              const f = filas[p.patient_id] || {}
              return (
                <Fragment key={p.patient_id}>
                <tr className={`border-t border-gray-50 ${hecha ? 'opacity-45' : f.sel ? 'bg-primary/5' : ''}`}>
                  <td className="py-1.5 px-2">
                    <input type="checkbox" checked={!!f.sel} disabled={hecha}
                      onChange={e => setFila(p.patient_id, { sel: e.target.checked })}/>
                  </td>
                  <td className="py-1.5 px-2">
                    <span className="font-medium text-gray-800">{p.name}</span>
                    <span className="block text-[11px] text-gray-400">
                      {p.department || SIN_AREA}
                      {hecha
                        ? <span className="text-green-600"> · ✓ ya capturada</span>
                        : !p.prefilled && <span className="text-amber-600"> · sin comanda previa, captura dieta</span>}
                    </span>
                  </td>
                  <td className="py-1.5 px-2">
                    <select value={f.diet_id || ''} disabled={hecha} className={cellCls}
                      onChange={e => setFila(p.patient_id, { diet_id: e.target.value })}>
                      <option value="">— Sin dieta —</option>
                      {diets.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                  </td>
                  <td className="py-1.5 px-2">
                    <select value={f.consistency || ''} disabled={hecha} className={cellCls}
                      onChange={e => setFila(p.patient_id, { consistency: e.target.value })}>
                      <option value="">— Sin definir —</option>
                      {CONSISTENCIAS.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </td>
                  {/* Doble porción: chips en vez de 5 columnas — la tabla ya es ancha */}
                  <td className="py-1.5 px-2">
                    <div className="flex gap-1 flex-wrap">
                      {DOBLES.map(o => {
                        const on = (f.double_portion || []).includes(o.value)
                        return (
                          <button key={o.value} type="button" disabled={hecha}
                            onClick={() => setFila(p.patient_id, {
                              double_portion: on
                                ? f.double_portion.filter(x => x !== o.value)
                                : [...(f.double_portion || []), o.value],
                            })}
                            className={`px-2 py-0.5 rounded text-[11px] border capitalize transition-colors
                              ${on ? 'bg-primary text-white border-primary' : 'bg-white text-gray-500 border-gray-200 hover:border-primary/40'}`}>
                            {o.label}
                          </button>
                        )
                      })}
                      <button type="button" disabled={hecha}
                        onClick={() => setFila(p.patient_id, { double_tray: !f.double_tray })}
                        /* `capitalize` como los chips de al lado: sin ella este
                           salía en minúscula y desentonaba en la fila. */
                        className={`px-2 py-0.5 rounded text-[11px] border capitalize transition-colors
                          ${f.double_tray ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-white text-gray-500 border-gray-200 hover:border-amber-300'}`}>
                        charola
                      </button>
                    </div>
                  </td>
                  {/* Notas: se piden solo cuando hacen falta, para no ensanchar cada renglón */}
                  <td className="py-1.5 px-2 text-center">
                    <button type="button" disabled={hecha}
                      onClick={() => setFila(p.patient_id, { notas: !f.notas })}
                      title={f.comments ? f.comments : 'Agregar notas para cocina'}
                      className={`px-2 py-0.5 rounded text-[11px] border transition-colors
                        ${f.comments ? 'bg-amber-100 text-amber-700 border-amber-300'
                                     : 'bg-white text-gray-400 border-gray-200 hover:border-primary/40'}`}>
                      📝
                    </button>
                  </td>
                </tr>
                {/* Caja de notas, justo debajo de SU paciente */}
                {f.notas && !hecha && (
                  <tr className="bg-amber-50/50">
                    <td></td>
                    <td colSpan={4} className="py-1.5 px-2">
                      <input value={f.comments || ''} autoFocus
                        onChange={e => setFila(p.patient_id, { comments: e.target.value })}
                        placeholder={`Notas para cocina — ${p.name}`}
                        className="w-full border border-amber-200 rounded px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-amber-400"/>
                    </td>
                  </tr>
                )}
                </Fragment>
              )
            })}
          </tbody>
        </table>

        {/* Con las enviadas ocultas, "todo listo" y "el filtro no halló a nadie"
            se verían igual: hay que decir cuál de las dos es. */}
        {!visibles.length && (
          <div className="text-center py-8 text-sm text-gray-400">
            {pendientes.length === 0 && hechos.size > 0
              ? <>✅ Todas las comandas de {mealLabel} ya se enviaron.
                  {ocultarHechas && <button onClick={() => setOcultarHechas(false)}
                    className="ml-1 text-primary hover:underline">Ver las {hechos.size} enviadas</button>}</>
              : 'Ningún paciente coincide con el filtro.'}
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-3 mt-4 flex-wrap">
        {botonConfirmar}
      </div>
    </div>
  )
}
