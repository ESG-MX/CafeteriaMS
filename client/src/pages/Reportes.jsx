import { useState, useEffect } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import ClientSearchSelect from '../components/ClientSearchSelect'
import { useAuth } from '../context/AuthContext'
import { descargarArchivo } from '../utils/descargas'
import { weeksOfMonth } from '../utils/semana'
import useUnidad from '../hooks/useUnidad'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import Pestanas from '../components/Pestanas'
import { pestanasDeReportes, pestanaActivaDeReportes, ofrecePlaca, REPORTES_PLACA } from '../utils/reportes'

// Primer y último día de un mes dado (YYYY-MM-DD)
function monthRange(year, month) {
  const from = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(year, month, 0).getDate()
  const to   = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return { from, to }
}

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio',
                     'Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']

const fmtDiaCorto = s => new Date(s + 'T00:00:00')
  .toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })

export default function Reportes() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  /* Elegir empresa ≠ ser administrador. Super Admin elige entre todas (y puede dejar «Todos»); una
     cuenta de empresas asignadas, entre las suyas y siempre con una elegida. Todo lo que aquí
     dependía de «elegir» (la lista, la unidad, el tipo, la partición de semanas) usa `puedeElegir`. */
  const emp = useEmpresaDePantalla()

  const now = new Date()
  const [dateMode,    setDateMode]    = useState('month')  // 'month' | 'week' | 'custom'
  // Día del Reporte Detallado de la placa (AAAA-MM-DD, en fecha LOCAL: toISOString daría UTC y a las 19:00 ya sería mañana)
  const hoyLocal = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const [placaDia,    setPlacaDia]    = useState(hoyLocal)
  const [placaReporte, setPlacaReporte] = useState('mensual')   // cuál de los dos reportes de la Placa
  const [semIdx,      setSemIdx]      = useState(0)        // semana del mes elegida
  const [selMonth,    setSelMonth]    = useState(now.getMonth() + 1)
  const [selYear,     setSelYear]     = useState(now.getFullYear())
  // Todas las unidades: los reportes de los tres tipos salen de esta pantalla
  const { clients } = useClients({ habilitado: emp.puedeElegir })
  // Empresa elegida en el filtro. De ella salen el tipo de unidad y cómo parte el mes
  // ('lunes' | 'mes'). Ver utils/semana.js
  const [elegidaEstado, setElegida]   = useState(null)
  const [filters,     setFilters]     = useState({
    client_id: emp.inicial,
    from: '', to: '',
  })
  /* Una cuenta de empresas asignadas ARRANCA con una empresa (la del token o la que eligió): no
     pasó por el selector, así que el objeto se busca en la lista. Sin esto el tipo de unidad y
     el modo de semanas quedarían sin saberse hasta que volviera a elegir. */
  const elegida = elegidaEstado || clients.find(c => String(c.id) === String(filters.client_id)) || null
  // null = todavía no eligió: abre en la primera pestaña de la unidad (la Placa, si es dual)
  const [tab,         setTab]         = useState(null)
  const [downloading, setDownloading] = useState(null)
  const [reportError, setReportError] = useState(null)


  /* El tipo de unidad decide qué reportes se ofrecen. `super_admin` lo toma de
     la empresa que elija en el filtro; los demás, de la suya.
     ⚠️ NO se cae a 'comedor': con ese default, un hospital cuya config no cargue
     vería los reportes de comedor —que en su unidad salen vacíos— y no los
     suyos. Sin tipo se muestran todos y el usuario elige. */
  /* La configuración COMPLETA de la unidad (formato, censo…): de ella depende si entrega PLACA. Para
     el operador es la que elija en el filtro; mientras no se sepa es `null` y la pestaña no se ofrece. */
  const { unidad } = useUnidad(emp.puedeElegir ? (filters.client_id || null) : session?.client_id)
  const propia = emp.puedeElegir ? null : unidad
  const conPlaca = ofrecePlaca(unidad)
  const clientType = emp.puedeElegir ? (elegida?.type || null)      : (propia?.tipo ?? null)
  const weekMode   = emp.puedeElegir ? (elegida?.week_mode || 'lunes') : (propia?.modoSemana ?? 'lunes')

  const handleClientChange = (c) => {
    setF('client_id', c ? String(c.id) : '')
    setElegida(c ? clients.find(x => x.id === c.id) || null : null)
  }

  const setF = (k, v) => setFilters(f => ({ ...f, [k]: v }))

  const buildParams = () => {
    const p = new URLSearchParams()
    if (filters.client_id) p.append('client_id', filters.client_id)
    const semana = weeksOfMonth(selYear, selMonth, weekMode)[semIdx]
    const { from, to } = dateMode === 'month' ? monthRange(selYear, selMonth)
      : dateMode === 'week' ? { from: semana?.from, to: semana?.to }
      : { from: filters.from, to: filters.to }
    if (from) p.append('from', from)
    if (to)   p.append('to',   to)
    return p
  }

  const download = async (type) => {
    if (downloading) return
    setDownloading(type)
    setReportError(null)
    if (type === 'placa' || type === 'placa-detallado') {
      const detallado = type === 'placa-detallado'
      if (detallado && !placaDia) { setReportError('Elige el día del reporte'); setDownloading(null); return }
      const mes = `${selYear}-${String(selMonth).padStart(2, '0')}`
      // El Detallado es de UN día; el Mensual, de un mes: cada uno manda solo su periodo
      const p = new URLSearchParams(detallado ? { fecha: placaDia } : { mes })
      if (filters.client_id) p.append('client_id', filters.client_id)
      try { await descargarArchivo(`/placa/${detallado ? 'detallado' : 'mensual'}?${p}`, detallado ? `placa_detallado_${placaDia}.xlsx` : `placa_mensual_${mes}.xlsx`) }
      catch (e) { setReportError(e.message) }
      finally { setDownloading(null) }
      return
    }
    // 'hospital' (cierre), 'detallado' y 'facturacion' pegan al reporte de comandas; el resto a purchases
    const COMANDA_FORMATS = ['hospital', 'detallado', 'facturacion']
    const isComandaReport = COMANDA_FORMATS.includes(type)
    const fmt = type === 'hospital' ? '' : `&format=${type}`   // hospital = default del builder
    const url = isComandaReport
      ? `/comandas/report?${buildParams()}${fmt}`
      : `/purchases/report/${type}?${buildParams()}`
    const filename = {
      detail:      'reporte_detalle.xlsx',
      payroll:     'reporte_nomina.xlsx',
      asistencia:  'reporte_asistencia.xlsx',
      hospital:   'reporte_hospital.xlsx',
      detallado:   'reporte_detallado.xlsx',
      facturacion: 'reporte_facturacion.xlsx',
    }[type]
    try {
      await descargarArchivo(url, filename)
    } catch (e) {
      setReportError(e.message)
    } finally {
      setDownloading(null)
    }
  }

  /* El tipo es un CONJUNTO de módulos: una unidad 'comedor,hospital' ofrece los
     reportes de los DOS, no uno u otro. Sin tipo conocido se muestran todos.
     La regla vive en utils/reportes.js (pura y probada). */
  const pestanas = pestanasDeReportes(clientType, conPlaca)
  const activa = pestanaActivaDeReportes(pestanas, tab)
  // La Placa tiene SU periodo: el mes (Reporte Mensual) o un día (Reporte Detallado). Se elige en los filtros.
  const modo = activa === 'placa' ? (placaReporte === 'detallado' ? 'dia' : 'month') : dateMode

  // Años disponibles (últimos 3 + actual)
  const years = Array.from({ length: 4 }, (_, i) => now.getFullYear() - 3 + i).reverse()
  // Semanas del mes elegido, recortadas a sus límites (ver utils/semana.js)
  const semanas = weeksOfMonth(selYear, selMonth, weekMode)

  return (
    /* Sin alto fijo: el scroll es el de la página (<main>, ver AppLayout), no el de la tarjeta. */
    <div>
      <h1 className="text-2xl font-bold text-gray-800 mb-6">Reportes</h1>

      <div className="bg-white rounded-xl shadow p-6 max-w-lg">
        <h2 className="text-sm font-semibold mb-4 text-gray-700">Filtros del reporte</h2>

        <div className="flex flex-col gap-3 mb-6">
          {/* Cliente */}
          {emp.puedeElegir ? (
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Cliente</label>
              <ClientSearchSelect
                clients={clients}
                value={filters.client_id}
                onChange={c => emp.cambiar(c, handleClientChange)}
                placeholder={isSuperAdmin ? 'Todos los clientes' : 'Buscar empresa…'}
                allowClear={isSuperAdmin} clearLabel="Todos los clientes"
              />
            </div>
          ) : (
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Cliente</label>
              <input value={session?.client_name || ''} readOnly
                className="w-full border rounded px-2 py-1.5 text-sm bg-gray-50 text-gray-500 cursor-not-allowed"/>
            </div>
          )}

          {/* Selector de periodo (en la Placa: mes completo o un día) */}
          <div>
            <label className="text-xs text-gray-600 block mb-1.5">Período</label>
            <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm">
              {(activa === 'placa' ? [['mensual', 'Mes completo'], ['detallado', 'Día']] : [['week', 'Semana'], ['month', 'Mes completo'], ['custom', 'Personalizado']]).map(([id, label]) => (
                <button key={id} onClick={() => activa === 'placa' ? setPlacaReporte(id) : setDateMode(id)}
                  className={`flex-1 py-2 font-medium transition-colors ${(activa === 'placa' ? placaReporte : dateMode) === id
                    ? 'bg-primary text-white'
                    : 'bg-white text-gray-600 hover:bg-gray-50'}`}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Modo: semana — el entregable de CONCILIACIÓN del cliente.
              Las semanas se listan por mes y RECORTADAS a sus límites, para que
              la suma de las conciliaciones dé el reporte mensual. */}
          {modo === 'week' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Mes</label>
                <select value={selMonth} onChange={e => { setSelMonth(Number(e.target.value)); setSemIdx(0) }}
                  className="w-full border rounded px-2 py-1.5 text-sm">
                  {MONTH_NAMES.map((m, i) => <option key={i+1} value={i+1}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Año</label>
                <select value={selYear} onChange={e => { setSelYear(Number(e.target.value)); setSemIdx(0) }}
                  className="w-full border rounded px-2 py-1.5 text-sm">
                  {years.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div className="col-span-2">
                <label className="text-xs text-gray-600 block mb-0.5">Semana a conciliar</label>
                <select value={semIdx} onChange={e => setSemIdx(Number(e.target.value))}
                  className="w-full border rounded px-2 py-1.5 text-sm">
                  {semanas.map((s, i) => (
                    <option key={i} value={i}>
                      Semana {s.n}: {fmtDiaCorto(s.from)} → {fmtDiaCorto(s.to)}
                      {s.parcial ? ' (recortada al mes)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <p className="col-span-2 text-[11px] text-gray-400 -mt-1">
                Las semanas se recortan al mes: sumadas dan exactamente el reporte mensual.
              </p>
            </div>
          )}

          {/* Modo: mes completo */}
          {modo === 'month' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Mes</label>
                <select value={selMonth} onChange={e => setSelMonth(Number(e.target.value))}
                  className="w-full border rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
                  {MONTH_NAMES.map((m, i) => (
                    <option key={i+1} value={i+1}>{m}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Año</label>
                <select value={selYear} onChange={e => setSelYear(Number(e.target.value))}
                  className="w-full border rounded px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
                  {years.map(y => <option key={y} value={y}>{y}</option>)}
                </select>
              </div>
              <div className="col-span-2 text-xs text-gray-400 -mt-1">
                {(() => { const { from, to } = monthRange(selYear, selMonth); return `${from}  →  ${to}` })()}
              </div>
            </div>
          )}

          {/* Modo: un día (Reporte Detallado de la Placa) */}
          {modo === 'dia' && (
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Día</label>
              <input type="date" value={placaDia} onChange={e => setPlacaDia(e.target.value)}
                className="w-full border rounded px-2 py-1 text-sm"/>
            </div>
          )}

          {/* Modo: período personalizado */}
          {modo === 'custom' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Fecha desde</label>
                <input type="date" value={filters.from} onChange={e => setF('from', e.target.value)}
                  className="w-full border rounded px-2 py-1 text-sm"/>
              </div>
              <div>
                <label className="text-xs text-gray-600 block mb-0.5">Fecha hasta</label>
                <input type="date" value={filters.to} onChange={e => setF('to', e.target.value)}
                  className="w-full border rounded px-2 py-1 text-sm"/>
              </div>
            </div>
          )}
        </div>

        {reportError && (
          <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm text-red-700">
            ❌ {reportError}
          </div>
        )}

        {/* Una sola pestaña (unidad de un solo módulo): no hace falta la barra */}
        {pestanas.length > 1 && <Pestanas opciones={pestanas} activa={activa} onCambio={setTab} />}

        <div className="flex flex-col gap-3">
          {/* Reportes de Comedor */}
          {activa === 'comedor' && (
            <>
              <button onClick={() => download('detail')} disabled={!!downloading}
                className="flex items-center gap-3 bg-primary-50 hover:bg-primary-100 border border-primary-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === 'detail' ? '⏳' : '📋'}</span>
                <div>
                  <div className="font-semibold text-navy-900">
                    {downloading === 'detail' ? 'Generando Excel...' : 'Reporte Desglosado'}
                  </div>
                  <div className="text-xs text-primary">Resumen por servicio + detalle de transacciones por empleado</div>
                </div>
              </button>
              <button onClick={() => download('payroll')} disabled={!!downloading}
                className="flex items-center gap-3 bg-green-50 hover:bg-green-100 border border-green-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === 'payroll' ? '⏳' : '📅'}</span>
                <div>
                  <div className="font-semibold text-green-800">
                    {downloading === 'payroll' ? 'Generando Excel...' : 'Reporte Cierre de Mes'}
                  </div>
                  <div className="text-xs text-green-600">Total por empleado y tipo de servicio para cierre mensual</div>
                </div>
              </button>
              {/* Asistencia: es de UNA unidad (el servidor rechaza «todos»), así que el operador debe elegirla */}
              {(() => {
                const faltaUnidad = isSuperAdmin && !filters.client_id
                return (
                  <button onClick={() => download('asistencia')} disabled={!!downloading || faltaUnidad}
                    className="flex items-center gap-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                    <span className="text-2xl">{downloading === 'asistencia' ? '⏳' : '👤'}</span>
                    <div>
                      <div className="font-semibold text-blue-900">
                        {downloading === 'asistencia' ? 'Generando Excel...' : 'Reporte de Asistencia'}
                      </div>
                      <div className="text-xs text-blue-600">
                        {faltaUnidad
                          ? 'Elige un cliente: este reporte se arma por empresa'
                          : 'Lista de comensales: cobros por empleado y por día'}
                      </div>
                    </div>
                  </button>
                )
              })()}
            </>
          )}

          {/* Reportes de Hospital */}
          {activa === 'hospital' && (
            <>
              <button onClick={() => download('hospital')} disabled={!!downloading}
                className="flex items-center gap-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === 'hospital' ? '⏳' : '🏥'}</span>
                <div>
                  <div className="font-semibold text-blue-900">
                    {downloading === 'hospital' ? 'Generando Excel...' : 'Cierre de Comandas'}
                  </div>
                  <div className="text-xs text-blue-600">Total por tipo de servicio + resumen de dietas por período</div>
                </div>
              </button>
              <button onClick={() => download('detallado')} disabled={!!downloading}
                className="flex items-center gap-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === 'detallado' ? '⏳' : '📋'}</span>
                <div>
                  <div className="font-semibold text-blue-900">
                    {downloading === 'detallado' ? 'Generando Excel...' : 'Reporte Detallado'}
                  </div>
                  <div className="text-xs text-blue-600">Una línea por comanda: paciente, área, dieta, consistencia, doble charola, observaciones</div>
                </div>
              </button>
              <button onClick={() => download('facturacion')} disabled={!!downloading}
                className="flex items-center gap-3 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === 'facturacion' ? '⏳' : '💵'}</span>
                <div>
                  <div className="font-semibold text-blue-900">
                    {downloading === 'facturacion' ? 'Generando Excel...' : 'Reporte de Facturación'}
                  </div>
                  <div className="text-xs text-blue-600">Por servicio × horario × día × precio → subtotal (estilo factura mensual)</div>
                </div>
              </button>
            </>
          )}

          {/* Placa: el periodo (mes o día) se elige ARRIBA, en los filtros, igual que en los demás reportes; aquí
              solo va el reporte que corresponde a ese periodo. */}
          {activa === 'placa' && (() => {
            const rep = REPORTES_PLACA.find(r => r.id === placaReporte) || REPORTES_PLACA[0]
            const faltaDia = rep.porDia && !placaDia
            return (
              <button onClick={() => download(rep.descarga)} disabled={!!downloading || faltaDia}
                className="flex items-center gap-3 bg-primary-50 hover:bg-primary-100 border border-primary-200 rounded-lg p-4 text-left transition-colors disabled:opacity-60 disabled:cursor-not-allowed">
                <span className="text-2xl">{downloading === rep.descarga ? '⏳' : '📊'}</span>
                <div>
                  <div className="font-semibold text-navy-900">
                    {downloading === rep.descarga ? 'Generando Excel...' : rep.titulo}
                  </div>
                  <div className="text-xs text-primary">{faltaDia ? 'Elige el día del reporte' : rep.detalle}</div>
                </div>
              </button>
            )
          })()}
        </div>
      </div>
    </div>
  )
}
