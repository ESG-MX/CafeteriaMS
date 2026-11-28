import { useState, useEffect } from 'react'
import api from '../api'
import ClientSearchSelect from '../components/ClientSearchSelect'
import SearchSelect from '../components/SearchSelect'
import { useAuth } from '../context/AuthContext'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { serviciosPorNombre } from '../utils/serviciosPorNombre'

export default function Historial() {
  const { session } = useAuth()
  const isSuperAdmin = session?.role === 'super_admin'
  const emp = useEmpresaDePantalla()   // elegir empresa ≠ ser administrador

  const [purchases, setPurchases] = useState([])
  const [clients,   setClients]   = useState([])
  const [services,  setServices]  = useState([])
  const [filters,   setFilters]   = useState({
    client_id: emp.inicial,
    from: '', to: '', service_type_id: ''
  })

  const load = async () => {
    if (isSuperAdmin) {
      const [p, c, s] = await Promise.all([
        api.get('/purchases', { params: filters }),
        api.get('/clients'),
        api.get('/services'),
      ])
      setPurchases(p.data)
      setClients(c.data)
      setServices(s.data)
    } else {
      /* Una empresa: la del token (admin_empresa) o la que ELIGIÓ una cuenta de empresas asignadas.
         De esa salen los servicios; y esta cuenta, además, necesita sus empresas para el selector. */
      const cid = emp.esConsulta ? emp.elegida : session.client_id
      const [p, clientData, mias] = await Promise.all([
        api.get('/purchases', { params: filters }),
        api.get(`/clients/${cid}`),
        emp.esConsulta ? api.get('/clients/mine') : Promise.resolve(null),
      ])
      if (mias) setClients(mias.data)
      setPurchases(p.data)
      // Solo los servicios asignados a su empresa
      const assignedServices = (clientData.data.services || [])
        .filter(s => s.service_active !== 0)
        .map(s => ({ id: s.service_type_id, name: s.service_name }))
      setServices(assignedServices)
    }
  }

  useEffect(() => { load() }, [])

  const setF = (k, v) => setFilters(f => ({ ...f, [k]: v }))

  const total = purchases.filter(p => p.status === 'approved').reduce((s, p) => s + p.price, 0)

  return (
    /* Altura = viewport − barra superior (3.5rem) − relleno de <main> (3rem): el scroll lo tiene la tabla,
       no la página. Si cambian esas medidas en AppLayout, se ajusta aquí (igual que Usuarios). */
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <h1 className="text-2xl font-bold text-gray-800 mb-4 shrink-0">Historial de Compras</h1>

      <div className="bg-white rounded-xl shadow p-4 mb-4 flex flex-wrap gap-3 items-end shrink-0">
        {emp.puedeElegir ? (
          <div className="w-48">
            <label className="text-xs text-gray-600 block mb-0.5">Cliente</label>
            <ClientSearchSelect
              clients={clients}
              value={filters.client_id}
              onChange={c => emp.cambiar(c, x => setF('client_id', x ? String(x.id) : ''))}
              placeholder={emp.esConsulta ? 'Buscar empresa…' : 'Todos'}
              allowClear={isSuperAdmin}
            />
          </div>
        ) : (
          <div className="w-48">
            <label className="text-xs text-gray-600 block mb-0.5">Cliente</label>
            <input value={session?.client_name || ''} readOnly
              className="w-full border rounded px-2 py-1.5 text-sm bg-gray-50 text-gray-500 cursor-not-allowed"/>
          </div>
        )}
        <div className="w-48">
          <label className="text-xs text-gray-600 block mb-0.5">Servicio</label>
          {/* Sin nombres repetidos: las dos «Cena» (partidas por la medianoche) son UNA opción */}
          <SearchSelect
            options={serviciosPorNombre(services)}
            value={filters.service_type_id}
            onChange={s => setF('service_type_id', s ? String(s.id) : '')}
            placeholder="Todos"
            allowClear
          />
        </div>
        <div>
          <label className="text-xs text-gray-600 block">Desde</label>
          <input type="date" value={filters.from} onChange={e=>setF('from',e.target.value)} className="border rounded px-2 py-1 text-sm mt-0.5"/>
        </div>
        <div>
          <label className="text-xs text-gray-600 block">Hasta</label>
          <input type="date" value={filters.to} onChange={e=>setF('to',e.target.value)} className="border rounded px-2 py-1 text-sm mt-0.5"/>
        </div>
        <button onClick={load} className="bg-primary text-white px-4 py-2 rounded text-sm">Buscar</button>
        <div className="ml-auto text-right">
          <div className="text-xs text-gray-500">Total aprobado</div>
          <div className="text-xl font-bold text-primary-500">${total.toFixed(2)}</div>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow overflow-hidden flex flex-col flex-1 min-h-0">
        <div className="flex-1 min-h-0 overflow-auto">
        <table className="w-full text-sm">
          <thead className="border-b">
            <tr>{['Fecha/Hora','Cliente','No. Emp.','Empleado','Servicio','Precio'].map(h=><th key={h} className="sticky top-0 z-10 bg-gray-50 text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase">{h}</th>)}</tr>
          </thead>
          <tbody>
            {purchases.map(p => (
              <tr key={p.id} className="border-b hover:bg-gray-50">
                <td className="px-4 py-2 text-xs text-gray-500 whitespace-nowrap">{new Date(p.created_at).toLocaleString('es-MX')}</td>
                <td className="px-4 py-2 text-xs">{p.client_name}</td>
                <td className="px-4 py-2 font-mono text-xs">{p.employee_number}</td>
                <td className="px-4 py-2 text-xs">{p.employee_name || '—'}</td>
                <td className="px-4 py-2 text-xs">
                  {p.service_name}
                  {/* La columna «Estado» se quitó: casi todo es «Aprobado» y solo estorbaba. Lo que SÍ
                      importa se sigue viendo, pero solo cuando ocurre: un cobro rechazado (no suma al
                      total) y uno que cobró sin que nadie pudiera validar su límite. */}
                  {p.status !== 'approved' && (
                    <span className="ml-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 text-red-600">
                      Rechazado
                    </span>
                  )}
                  {p.over_limit === 1 && (
                    <span className="ml-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700"
                          title="Se capturó sin conexión: no se pudo validar el límite del empleado">
                      Excedente
                    </span>
                  )}
                </td>
                <td className="px-4 py-2 font-medium">${p.price.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {purchases.length === 0 && <p className="text-center text-gray-400 py-8">Sin registros</p>}
        </div>
        {purchases.length === 1000 && (
          <div className="bg-amber-50 border-t border-amber-200 px-4 py-3 text-sm text-amber-800 flex items-center gap-2 shrink-0">
            ⚠️ Se muestran los primeros <strong>1,000 registros</strong>. Usa los filtros de fecha para ver un rango más específico.
          </div>
        )}
      </div>
    </div>
  )
}
