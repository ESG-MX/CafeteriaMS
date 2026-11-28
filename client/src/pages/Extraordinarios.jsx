import { useState, useEffect, useCallback } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import { nombreComensal } from '../utils/formato'
import Pestanas from '../components/Pestanas'
import { M, tiene } from '../context/modulos'
import useUnidad from '../hooks/useUnidad'
import { esDualSimple } from '../utils/vales'

/* Vista de SOLO LECTURA para el hospital: lo que el operador registró a su nombre
   fuera de la comanda normal. No hay endpoint propio ni datos nuevos — son los
   mismos campos que ya se capturan en /vales, solo expuestos.
   Ver CLAUDE.md → Extraordinarios. */

const MEALS = {
  desayuno: 'Desayuno', comida: 'Comida', cena: 'Cena',
  colacion_matutina: 'Matutina', colacion_vespertina: 'Vespertina',
}
const ymd = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const hoy = () => ymd(new Date())
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d) }
const inicioMes = () => { const d = new Date(); return ymd(new Date(d.getFullYear(), d.getMonth(), 1)) }

// Rangos rápidos: sin ellos, revisar la semana pasada son cuatro tecleos de fecha.
const RANGOS = [
  ['Hoy',        () => ({ from: hoy(), to: hoy() })],
  ['Ayer',       () => ({ from: haceDias(1), to: haceDias(1) })],
  ['7 días',     () => ({ from: haceDias(6), to: hoy() })],
  ['Este mes',   () => ({ from: inicioMes(), to: hoy() })],
]

const hora = (d) => d ? new Date(d).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) : '—'
const dia  = (d) => d
  ? new Date(String(d).slice(0, 10) + 'T00:00:00').toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })
  : '—'

/* Tipo de vale: solo tiene sentido en una unidad con comedor y hospital (la dual), que es donde existen
   los vales de FORÁNEOS. En el resto el listado no se dibuja. El filtro lo resuelve el servidor
   (`tipo`), igual que en Historial de Comandas. */
const Th = ({ children }) => (
  <th className="sticky top-0 z-10 bg-gray-50 text-left px-3 py-2 text-xs font-semibold text-gray-500 uppercase">{children}</th>
)
const Vacio = ({ cols, texto }) => (
  <tr><td colSpan={cols} className="text-center py-10 text-gray-400 text-sm">{texto}</td></tr>
)

export default function Extraordinarios() {
  const { session } = useAuth()
  const clientId = session?.client_id

  const [rango, setRango] = useState({ from: hoy(), to: hoy() })
  const [tab, setTab]   = useState('vales')
  const [q, setQ]       = useState('')         // busca por folio, piso/paciente, área o quien autorizó (lo resuelve el servidor)
  const [tipo, setTipo] = useState('')         // '' = todos | 'sin_foraneos' | 'foraneos'
  const conTipos = tiene(session?.client_type, M.COMEDOR) && tiene(session?.client_type, M.HOSPITAL)
  /* La dual simple (Demo Simple) no ofrece Colaciones: son de Demo Company C. `unidad` en null = todavía no
     se sabe, y ahí tampoco se dibuja la pestaña (con un default aparecería un momento). */
  const { unidad } = useUnidad(clientId)
  const verColaciones = !!unidad && !esDualSimple(unidad)
  const [data, setData] = useState(null)   // null = todavía no se sabe
  const [error, setError] = useState('')

  /* Se consulta el endpoint de RANGO, el mismo del historial: ya pagina y ya
     acota. `extra` va aparte porque setRango es asíncrono y un rango rápido
     consultaría con las fechas anteriores. */
  const cargar = useCallback((extra = {}) => {
    if (!clientId) return
    setError('')
    api.get('/comandas/history', { params: { client_id: clientId, ...rango, q: q.trim() || undefined, tipo: (conTipos && tipo) || undefined, ...extra } })
      .then(r => setData(r.data))
      .catch(e => { setData({ rows: [] }); setError(e.response?.data?.error || 'No se pudo cargar') })
  }, [clientId, rango, q, tipo, conTipos])
  useEffect(() => { cargar() }, [clientId])

  const aplicarRango = (calc) => { const r = calc(); setRango(r); cargar(r) }
  const rows = data?.rows

  const vales      = (rows || []).filter(c => c.vale_authorized_by)
  const colaciones = (rows || []).filter(c => String(c.meal || '').startsWith('colacion'))
  /* Qué es la persona del vale depende de la unidad: con censo (Demo Company C) es un PACIENTE con nombre;
     en una unidad simple (Demo Simple) es un PISO, o un lote de «N Foráneos». Se rotula por lo que
     traen las filas y no por un nombre fijo. */
  const rotuloComensal = vales.some(c => c.patient_name) ? 'Paciente' : 'Piso / Foráneos'

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* ARRIBA, siempre visible: título y filtros. Abajo solo se desplaza el grid. */}
      <div className="shrink-0">
      <div className="mb-4">
        <h1 className="text-2xl font-bold text-gray-800">Extraordinarios</h1>
        <p className="text-sm text-gray-500">
          Lo que se registró fuera de la comanda normal. Solo consulta.
        </p>
      </div>

      <div className="bg-white rounded-xl shadow p-4 mb-4">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Desde</label>
            <input type="date" value={rango.from} onChange={e => setRango(r => ({ ...r, from: e.target.value }))}
              className="border rounded-lg px-2 py-1.5 text-sm"/>
          </div>
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Hasta</label>
            <input type="date" value={rango.to} onChange={e => setRango(r => ({ ...r, to: e.target.value }))}
              className="border rounded-lg px-2 py-1.5 text-sm"/>
          </div>
          {conTipos && (
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Tipo</label>
              <select value={tipo} onChange={e => { setTipo(e.target.value); cargar({ tipo: e.target.value || undefined }) }}
                className="border rounded-lg px-2 py-1.5 text-sm">
                <option value="">Todos</option>
                <option value="sin_foraneos">Hospital</option>
                <option value="foraneos">Foráneos</option>
              </select>
            </div>
          )}
          <div className="min-w-[16rem] flex-1 max-w-md">
            <label className="text-xs text-gray-600 block mb-0.5">Buscar</label>
            <input type="search" value={q} maxLength={60} onChange={e => setQ(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); cargar() } }}
              placeholder="Folio, piso, paciente o quien autorizó"
              className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
          </div>
          <button onClick={() => cargar()}
            className="bg-primary text-white rounded-lg px-4 py-1.5 text-sm">Buscar</button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 mt-3">
          {RANGOS.map(([label, calc]) => (
            <button key={label} onClick={() => aplicarRango(calc)}
              className="border rounded-full px-3 py-1 text-xs text-gray-600 hover:border-primary hover:text-primary">
              {label}
            </button>
          ))}
        </div>
      </div>

      {error && <p className="text-danger text-sm mb-3">{error}</p>}
      </div>{/* fin de lo fijo de arriba */}

      {/* ABAJO: las pestañas quedan fijas y el grid ocupa el resto del alto, con su propio scroll y el
          encabezado de columnas pegado arriba. */}
      <div className="flex-1 min-h-0 flex flex-col">
      <div className="shrink-0">
        <Pestanas activa={verColaciones ? tab : 'vales'} onCambio={setTab} opciones={[
          { id: 'vales', label: `📄 Vales (${vales.length})` },
          ...(verColaciones ? [{ id: 'colaciones', label: `🥤 Colaciones (${colaciones.length})` }] : []),
        ]} />
      </div>

      <div className="flex-1 min-h-0 bg-white rounded-xl shadow overflow-auto">
        {tab === 'vales' || !verColaciones ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                <Th>Fecha</Th><Th>Hora de registro</Th><Th>Folio</Th><Th>{rotuloComensal}</Th><Th>Área</Th>
                <Th>Servicio</Th><Th>Autorizado por</Th><Th>Motivo / notas</Th>
              </tr>
            </thead>
            <tbody>
              {!rows ? <Vacio cols={8} texto="Cargando…"/>
                : vales.length === 0 ? <Vacio cols={8} texto="Sin vales en el rango."/>
                : vales.map(c => (
                  <tr key={c.id} className="border-b hover:bg-gray-50">
                    <td className="px-3 py-2 text-xs">{dia(c.service_date)}</td>
                    <td className="px-3 py-2 text-xs">{hora(c.created_at)}</td>
                    <td className="px-3 py-2 text-xs font-mono">{c.vale_folio || '—'}</td>
                    <td className="px-3 py-2">{nombreComensal(c)}</td>
                    <td className="px-3 py-2 text-xs text-gray-600">{c.department || '—'}</td>
                    <td className="px-3 py-2 text-xs">{MEALS[c.meal] || c.meal}</td>
                    <td className="px-3 py-2 text-xs">{c.vale_authorized_by}</td>
                    <td className="px-3 py-2 text-xs text-gray-600">{c.comments || ''}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr><Th>Fecha</Th><Th>Hora del papel</Th><Th>Área</Th><Th>Turno</Th><Th>Cantidad</Th></tr>
            </thead>
            <tbody>
              {!rows ? <Vacio cols={5} texto="Cargando…"/>
                : colaciones.length === 0 ? <Vacio cols={5} texto="Sin colaciones en el rango."/>
                : colaciones.map(c => (
                  <tr key={c.id} className="border-b hover:bg-gray-50">
                    <td className="px-3 py-2 text-xs">{dia(c.service_date)}</td>
                    {/* La hora que venía escrita en el papel; el formato a veces
                        llega sin ella, y ahí se muestra la de registro. */}
                    <td className="px-3 py-2 text-xs">
                      {c.comments || <span className="text-gray-400">{hora(c.created_at)}</span>}
                    </td>
                    <td className="px-3 py-2">{c.department || '—'}</td>
                    <td className="px-3 py-2 text-xs">{MEALS[c.meal] || c.meal}</td>
                    <td className="px-3 py-2 font-semibold">{c.bulk_qty ?? '—'}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </div>
      </div>
    </div>
  )
}
