import { useState, useEffect } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import useUnidad from '../hooks/useUnidad'
import useClients from '../hooks/useClients'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import ClientSearchSelect from '../components/ClientSearchSelect'
import Toggle from '../components/Toggle'
import { M, tiene } from '../context/modulos'
import { money } from '../utils/formato'
import { RANGOS, rangoDe, fmtRango } from '../utils/rangos'

// Celdas de encabezado y de total (el alineado se agrega al usarlas). En «Consumo por día» van PEGADAS dentro de su
// tabla acotada (sticky); el detalle también pega su encabezado y deja la paginación fuera del scroll.
const ENCABEZADO = 'px-4 py-1.5 text-xs font-semibold text-gray-500 uppercase '
const ENCABEZADO_FIJO = 'sticky top-0 z-10 bg-gray-50 ' + ENCABEZADO
const TOTAL_FIJO = 'sticky bottom-0 z-10 bg-navy-900 px-4 py-2 '

export default function Consumo() {
  const { session } = useAuth()
  /* Esta pantalla nunca tuvo selector. Una cuenta de empresas asignadas lo necesita: trabaja con
     la empresa que ELIGE, no con la del token. Los demás roles siguen igual. */
  const emp = useEmpresaDePantalla()
  const { clients } = useClients({ habilitado: emp.esConsulta })
  const clientId = emp.esConsulta ? Number(emp.elegida) : session?.client_id

  /* La bandera decide si esta unidad ve el detalle por persona. `null` = todavía
     no se sabe: con `false` de default la tabla parpadearía al cargar. */
  const { unidad, recargar } = useUnidad(clientId)
  const verDetalle = unidad ? !!unidad.shows_employee_detail : null

  /* El interruptor de esa bandera vive AQUÍ porque solo afecta a esta pantalla. Solo lo mueve el operador
     (el servidor lo exige: `shows_employee_detail` es un ajuste de alcance 'operador') y solo en una unidad
     con comedor. Antes era una casilla del modal de Clientes. */
  const veInterruptor = !!unidad && tiene(unidad.tipo, M.COMEDOR)
  const puedeCambiarDetalle = (session?.role === 'super_admin' || session?.role === 'admin_empresa') && veInterruptor
  const [guardandoDetalle, setGuardandoDetalle] = useState(false)
  const [errorAjuste, setErrorAjuste] = useState('')
  const cambiarDetalle = async (val) => {
    setGuardandoDetalle(true); setErrorAjuste('')
    try {
      await api.put(`/clients/${clientId}/settings`, { shows_employee_detail: val ? 1 : 0 })
      await recargar()
    } catch (e) { setErrorAjuste(e.response?.data?.error || 'No se pudo guardar el cambio') }
    finally { setGuardandoDetalle(false) }
  }

  const [rango,   setRango]   = useState(() => ({ id: 'mes', ...rangoDe('mes') }))
  const [byDay,   setByDay]   = useState([])
  const [bySvc,   setBySvc]   = useState([])
  const [loading, setLoading] = useState(false)
  // Servicios presentes. Salen de los DATOS: el catálogo es por unidad.
  const [servicios, setServicios] = useState([])
  // null = todos. Filtra sin cambiarle la forma a la tabla.
  const [filtroSvc, setFiltroSvc] = useState(null)

  // Detalle por colaborador (paginado, con buscador)
  const [detalle, setDetalle] = useState({ rows: [], page: 1, pages: 1, total: 0 })
  const [busca,   setBusca]   = useState('')
  const [pagina,  setPagina]  = useState(1)
  const [cargandoDet, setCargandoDet] = useState(false)
  const [errorDet, setErrorDet] = useState('')

  const params = () => {
    const p = { from: rango.from, to: rango.to }
    if ((session?.role === 'super_admin' || emp.esConsulta) && clientId) p.client_id = clientId
    return p
  }

  const load = async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/purchases/consumo', { params: params() })
      setByDay(data.byDay || [])
      setBySvc(data.byService || [])
      const svs = data.servicios || []
      setServicios(svs)
      // Un servicio que no exista en el período nuevo dejaría la tabla vacía
      setFiltroSvc(prev => (prev && svs.includes(prev) ? prev : null))
    } finally { setLoading(false) }
  }

  useEffect(() => { load(); setPagina(1) }, [rango.from, rango.to])

  // El detalle sigue al rango, al filtro de servicio y al buscador
  useEffect(() => {
    if (!verDetalle) return
    let vivo = true
    setCargandoDet(true)
    const t = setTimeout(() => {
      api.get('/purchases/consumo/detalle', {
        params: { ...params(), service: filtroSvc || undefined, q: busca.trim() || undefined, page: pagina },
      })
        .then(r => { if (vivo) { setDetalle(r.data); setErrorDet('') } })
        /* 🚨 Un fallo NO se pinta como "sin registros": eso hizo que un 500 se
           leyera como que no hubo consumo. Se dice lo que pasó. */
        .catch(e => {
          if (!vivo) return
          setDetalle({ rows: [], page: 1, pages: 1, total: 0 })
          setErrorDet(e?.response?.data?.error || 'No se pudo cargar el detalle')
        })
        .finally(() => { if (vivo) setCargandoDet(false) })
    }, busca ? 300 : 0)   // el buscador se teclea: no una petición por letra
    return () => { vivo = false; clearTimeout(t) }
  }, [verDetalle, rango.from, rango.to, filtroSvc, busca, pagina])

  // Totales del período
  const periodQty   = byDay.reduce((s, d) => s + Number(d.cantidad), 0)
  const periodTotal = byDay.reduce((s, d) => s + Number(d.total), 0)

  /* El desglose se pide con un FILTRO, no con una columna por servicio: la
     tabla conserva su forma —Día · Cantidad · Monto— y lo único que cambia es
     de qué servicio son esas cifras. Una matriz daba el dato y volvía la
     pantalla ilegible. */
  const filasDia = filtroSvc
    ? byDay
        .map(d => ({ dia: d.dia, ...(d.porServicio?.[filtroSvc] || { cantidad: 0, total: 0 }) }))
        .filter(d => d.cantidad > 0)
    : byDay
  const filtroQty   = filasDia.reduce((n, d) => n + Number(d.cantidad), 0)
  const filtroTotal = filasDia.reduce((n, d) => n + Number(d.total), 0)

  const fmtDay = s => {
    const d = new Date(String(s).slice(0, 10) + 'T00:00:00')
    return d.toLocaleDateString('es-MX', { weekday: 'short', day: '2-digit', month: 'short' })
  }
  const aplicarRango = (id) => { setRango({ id, ...rangoDe(id) }); setPagina(1) }
  const aplicarFecha = (campo, v) => { setRango(r => ({ ...r, id: 'libre', [campo]: v })); setPagina(1) }

  const chip = (activo) => 'px-2.5 py-1 rounded-full text-xs border transition-colors ' + (
    activo ? 'bg-primary text-white border-primary'
           : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50')

  return (
    <div className="w-full">
      {/* BLOQUE FIJO: título, interruptor, filtros y total se quedan arriba mientras el contenido se desplaza
          (el scroll es el de <main>, en AppLayout). `-top-6 -mx-6 px-6 pt-6` anula el relleno de <main> para que
          lo que pasa por detrás no se asome por los lados ni por arriba. */}
      <div className="sticky -top-6 z-20 -mx-6 -mt-6 px-6 pt-6 pb-4 bg-gray-50">
      {/* Encabezado: el título a la izquierda y el interruptor del detalle a la derecha */}
      <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-800 mb-1">Consumo</h1>
          <p className="text-sm text-gray-500">Vista informativa de tu consumo. No es el documento de cobro oficial.</p>
        </div>

        {/* Siempre visible en una unidad con comedor. Solo el operador lo mueve; los demás lo ven apagado, con su estado. */}
        {veInterruptor && (
          <div className="bg-white rounded-xl shadow px-3 py-2 flex items-start gap-3 max-w-md">
            <div className="pt-0.5">
              <Toggle size="sm" enabled={!!unidad.shows_employee_detail}
                onChange={cambiarDetalle} disabled={guardandoDetalle || !puedeCambiarDetalle} />
            </div>
            <div>
              <div className="text-sm font-medium text-gray-700">Detalle por colaborador</div>
              <div className="text-[11px] text-gray-400 leading-snug">
                Habilita abajo quién consumió qué (solo cobros aprobados) para el administrador de la
                unidad. {puedeCambiarDetalle ? '' : 'Solo el operador o el administrador de la unidad pueden cambiarlo.'}
              </div>
              {errorAjuste && <div className="text-xs text-danger mt-1">{errorAjuste}</div>}
            </div>
          </div>
        )}
      </div>

      {/* Solo cuentas de empresas asignadas, y solo si tienen más de una */}
      {emp.esConsulta && clients.length > 1 && (
        <div className="mb-3 max-w-xs">
          <label className="text-xs font-medium text-gray-500 block mb-1">Empresa</label>
          <ClientSearchSelect clients={clients} value={clientId}
            onChange={c => emp.cambiar(c)} placeholder="Buscar empresa…" />
        </div>
      )}

      {/* Barra superior: los filtros de fecha en UNA franja a la izquierda y el total del período al lado.
          Sin tarjeta "Hoy": con un rango libre mostraría $0.00 y se leería como que nadie consumió. */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-4 items-stretch">
        <div className="bg-white rounded-xl shadow px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex flex-wrap gap-1.5">
            {RANGOS.map(r => (
              <button key={r.id} onClick={() => aplicarRango(r.id)} className={chip(rango.id === r.id)}>
                {r.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <label className="flex items-center gap-2 text-xs text-gray-600">
              Desde
              <input type="date" value={rango.from} onChange={e => aplicarFecha('from', e.target.value)}
                className="border rounded-lg px-2.5 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"/>
            </label>
            <label className="flex items-center gap-2 text-xs text-gray-600">
              Hasta
              <input type="date" value={rango.to} onChange={e => aplicarFecha('to', e.target.value)}
                className="border rounded-lg px-2.5 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"/>
            </label>
          </div>
        </div>

        <div className="bg-white rounded-xl shadow border-l-4 border-primary px-6 py-3 flex flex-col justify-center lg:min-w-[15rem]">
          <div className="text-[11px] text-gray-500 uppercase tracking-wider font-medium">
            {fmtRango(rango.from, rango.to) || 'Período'}
          </div>
          <div className="text-3xl font-bold text-navy-900 leading-tight">{money(periodTotal)}</div>
          <div className="text-xs text-gray-500">{periodQty} consumo{periodQty !== 1 ? 's' : ''}</div>
        </div>
      </div>
      </div>{/* fin del bloque fijo */}

      {/* Dos columnas equilibradas (60 / 40) en la misma fila */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6 items-start mt-2">
        {/* Por día */}
        <div className="lg:col-span-3 bg-white rounded-xl shadow overflow-hidden">
          <div className="px-4 py-3 border-b bg-gray-50">
            <h2 className="text-sm font-semibold text-gray-700">
              Consumo por día{filtroSvc ? ' — ' + filtroSvc : ''}
            </h2>
            {/* El desglose que pidió el cliente: se elige el servicio, en vez de
                abrir una columna por cada uno. */}
            {servicios.length > 1 && (
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[null, ...servicios].map(sv => (
                  <button key={sv ?? 'todos'} onClick={() => { setFiltroSvc(sv); setPagina(1) }}
                    className={chip(filtroSvc === sv)}>
                    {sv ?? 'Todos'}
                  </button>
                ))}
              </div>
            )}
          </div>
          {loading ? (
            <p className="text-center text-gray-400 py-8 text-sm">Cargando...</p>
          ) : filasDia.length === 0 ? (
            <p className="text-center text-gray-400 py-8 text-sm">
              {filtroSvc ? 'Sin consumo de ' + filtroSvc + ' en este período' : 'Sin consumo en este período'}
            </p>
          ) : (
            /* Altura acotada (~320 px) con scroll PROPIO en el cuerpo: sin importar cuántos días abarque el rango,
               la tabla no se alarga. El encabezado queda arriba y el Total abajo (sticky en cada th/td, que es lo
               que funciona con tabla de bordes unidos). */
            <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-sm">
              <thead className="border-b">
                <tr>
                  <th className={ENCABEZADO_FIJO + 'text-left'}>Día</th>
                  <th className={ENCABEZADO_FIJO + 'text-center'}>Cantidad</th>
                  <th className={ENCABEZADO_FIJO + 'text-right'}>Monto</th>
                </tr>
              </thead>
              <tbody>
                {filasDia.map(d => (
                  <tr key={d.dia} className="border-b hover:bg-gray-50">
                    <td className="px-4 py-1.5 capitalize">{fmtDay(d.dia)}</td>
                    <td className="px-4 py-1.5 text-center">{d.cantidad}</td>
                    <td className="px-4 py-1.5 text-right font-medium">{money(d.total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="text-white font-semibold">
                  <td className={TOTAL_FIJO}>Total</td>
                  <td className={TOTAL_FIJO + 'text-center'}>{filtroQty}</td>
                  <td className={TOTAL_FIJO + 'text-right'}>{money(filtroTotal)}</td>
                </tr>
              </tfoot>
            </table>
            </div>
          )}
        </div>

        {/* Por servicio — el acumulado del período, y leyenda de los filtros */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow overflow-hidden">
          <div className="px-4 py-3 border-b bg-gray-50">
            <h2 className="text-sm font-semibold text-gray-700">Consumo por servicio</h2>
          </div>
          {loading ? (
            <p className="text-center text-gray-400 py-8 text-sm">Cargando...</p>
          ) : bySvc.length === 0 ? (
            <p className="text-center text-gray-400 py-8 text-sm">Sin consumo en este período</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 border-b">
                <tr>
                  <th className="text-left px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Servicio</th>
                  <th className="text-center px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Cantidad</th>
                  <th className="text-right px-4 py-2 text-xs font-semibold text-gray-500 uppercase">Monto</th>
                </tr>
              </thead>
              <tbody>
                {bySvc.map(s => (
                  <tr key={s.service_name}
                      onClick={() => { setFiltroSvc(filtroSvc === s.service_name ? null : s.service_name); setPagina(1) }}
                      className={'border-b cursor-pointer ' + (
                        filtroSvc === s.service_name ? 'bg-primary/10' : 'hover:bg-gray-50')}>
                    <td className="px-4 py-2">{s.service_name}</td>
                    <td className="px-4 py-2 text-center">{s.cantidad}</td>
                    <td className="px-4 py-2 text-right font-medium">{money(s.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Detalle por colaborador — solo si la unidad lo tiene habilitado */}
      {verDetalle && (
        <div className="bg-white rounded-xl shadow overflow-hidden mt-6">
          <div className="px-4 py-3 border-b bg-gray-50 flex items-center gap-x-6 gap-y-2 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold text-gray-700">
                Detalle por colaborador{filtroSvc ? ' — ' + filtroSvc : ''}
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                {detalle.total} registro{detalle.total !== 1 ? 's' : ''} en el período
              </p>
            </div>
            <input value={busca} onChange={e => { setBusca(e.target.value); setPagina(1) }}
              placeholder="Buscar por nombre o número..."
              className="border rounded-lg px-3 py-1.5 text-sm w-72 max-w-full focus:outline-none focus:ring-2 focus:ring-primary/30"/>
          </div>

          {cargandoDet ? (
            <p className="text-center text-gray-400 py-8 text-sm">Cargando...</p>
          ) : errorDet ? (
            <p className="text-center text-red-600 py-8 text-sm">⚠️ {errorDet}</p>
          ) : detalle.rows.length === 0 ? (
            <p className="text-center text-gray-400 py-8 text-sm">Sin registros con estos filtros</p>
          ) : (
            <>
              <div className="max-h-80 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="border-b">
                    <tr>
                      {['Número', 'Nombre', 'Servicio', 'Cantidad', 'Precio unitario', 'Subtotal'].map((h, i) => (
                        <th key={h} className={ENCABEZADO_FIJO + 'whitespace-nowrap ' +
                          (i >= 4 ? 'text-right' : i === 3 ? 'text-center' : 'text-left')}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {detalle.rows.map((r, i) => (
                      <tr key={`${r.employee_number}-${r.service_name}-${r.price}-${i}`} className="border-b hover:bg-gray-50">
                        <td className="px-4 py-1 font-mono text-xs whitespace-nowrap">{r.employee_number}</td>
                        <td className="px-4 py-1">{r.employee_name || '—'}</td>
                        <td className="px-4 py-1 text-xs">{r.service_name}</td>
                        <td className="px-4 py-1 text-center">{r.cantidad}</td>
                        <td className="px-4 py-1 text-right text-gray-500">{money(r.price)}</td>
                        <td className="px-4 py-1 text-right font-medium">{money(r.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {detalle.pages > 1 && (
                <div className="flex items-center justify-between px-4 py-2.5 border-t bg-gray-50 text-xs text-gray-600">
                  <span>Página {detalle.page} de {detalle.pages}</span>
                  <div className="flex gap-2">
                    <button disabled={detalle.page <= 1} onClick={() => setPagina(p => p - 1)}
                      className="px-3 py-1 border rounded-lg disabled:opacity-40 hover:bg-white">Anterior</button>
                    <button disabled={detalle.page >= detalle.pages} onClick={() => setPagina(p => p + 1)}
                      className="px-3 py-1 border rounded-lg disabled:opacity-40 hover:bg-white">Siguiente</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
