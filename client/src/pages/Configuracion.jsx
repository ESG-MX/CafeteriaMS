import { useState, useEffect, useCallback } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import useUnidad from '../hooks/useUnidad'
import useEmpresaDePantalla from '../hooks/useEmpresaDePantalla'
import { useAuth } from '../context/AuthContext'
import Toggle from '../components/Toggle'
import ClientSearchSelect from '../components/ClientSearchSelect'
import HorariosServicio from '../components/HorariosServicio'
import { profileOf, COMANDA_PROFILES } from '../config/comandaProfiles'
import { TICKET_TEMPLATES } from '../config/ticketTemplates'
import Pestanas from '../components/Pestanas'
import ServiciosContratados from './configuracion/ServiciosContratados'
import { MODALIDADES, modalidadDe } from '../utils/eventosLector'
import { metodosOfrecidos } from '../utils/metodosCobro'
import { esVistaReducida, tieneAvanzadas, faltaServicioBase, limpiarHuerfanos, textoCargoAutomatico } from '../utils/facturacion'

// Mismo catálogo que la captura: la lista de áreas vive una sola vez.
const AREAS = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'department')?.options || []
// ⏳ Provisional, junto con CapturaServicioBulk: se rehará con los tickets.
const CONCEPTOS_BULK = ['Hermanos', 'Hermano Félix', 'Residentes']

// Opciones de doble porción — del MISMO catálogo que usa la captura, para que
// no acaben con listas distintas. Ver CLAUDE.md → Perfiles de comanda.
const EXTRAS = profileOf('detailed').fields.find(f => f.type === 'double')?.options || []

/* 🚨 Huella y facial van SEPARADOS aunque los dos sean biométricos: son
   dispositivos distintos y cada unidad tiene uno. El catálogo real vive en el
   servidor (`ALL_METHODS` en services/clients.service.js); esto solo pinta.
   Un método sin entrada aquí saldría sin ícono ni texto. */
// Lo que trae un lector recién dado de alta. `usuario: admin` porque el
// aparato no admite otra cuenta (ver COBRO-FACIAL.md → La credencial del lector).
const VACIO = { ip: '', puerto: 80, usuario: 'admin', clave: '', minors: '75' }

const METHOD_INFO = {
  employee_number: { icon: '🔢', label: 'Número de Empleado',    desc: 'El empleado ingresa su número de empleado manualmente.' },
  biometric:       { icon: '👆', label: 'Lector de huella USB',  desc: 'El empleado pasa su huella por el lector USB de la caja; el navegador compara.' },
  /* ⚠️ La llave dice el MECANISMO (un aparato externo hace el cotejo) y la
     etiqueta es genérica: el mismo aparato cobra por rostro, por huella o por
     las dos, y eso se elige abajo (`MODALIDADES`). Con "huella" en las dos
     tarjetas no se distinguía el lector USB de la terminal. */
  external_device: { icon: '🖥️', label: 'Terminal biométrica',   desc: 'El empleado se identifica en la terminal de la unidad (rostro o huella); la terminal compara.' },
}

function CompanyMethods({ clientId, clientName, onMetodos }) {
  const [methods, setMethods] = useState([])
  const [saving, setSaving] = useState(null)

  const load = () =>
    api.get(`/clients/${clientId}/scan-methods`)
      .then(r => { setMethods(r.data); onMetodos?.(r.data) })

  useEffect(() => { if (clientId) load() }, [clientId])

  const toggle = async (method, newVal) => {
    setSaving(method)
    try {
      await api.put(`/clients/${clientId}/scan-methods/${method}`, { enabled: newVal })
      setMethods(m => {
        const lista = m.map(x => x.key === method ? { ...x, enabled: newVal ? 1 : 0 } : x)
        onMetodos?.(lista)
        return lista
      })
    } catch (e) { alert(e.response?.data?.error || 'Error') }
    finally { setSaving(null) }
  }

  if (!clientId) return (
    <div className="text-center text-gray-400 py-12">Selecciona una empresa para configurar</div>
  )

  return (
    <div>
      {clientName && <h2 className="text-lg font-semibold text-gray-700 mb-4">🏢 {clientName}</h2>}
      <div className="flex flex-col gap-3">
        {metodosOfrecidos(methods).map(m => {
          const info = METHOD_INFO[m.key] || {}
          return (
            <div key={m.key}
              className={`flex items-center gap-4 bg-white rounded-xl shadow-sm border-2 p-5 transition-all
                ${m.enabled ? 'border-primary-200 bg-primary-50/30' : 'border-gray-100'}`}>
              <div className={`text-4xl w-14 h-14 flex items-center justify-center rounded-xl
                ${m.enabled ? 'bg-primary-100' : 'bg-gray-100'}`}>
                {info.icon}
              </div>
              <div className="flex-1">
                <div className="font-semibold text-gray-800">{info.label}</div>
                <div className="text-sm text-gray-500 mt-0.5">{info.desc}</div>                
              </div>
              <div className="flex items-center gap-3">
                <span className={`text-xs font-medium ${m.enabled ? 'text-primary' : 'text-gray-400'}`}>
                  {saving === m.key ? '...' : m.enabled ? 'Habilitado' : 'Deshabilitado'}
                </span>
                <Toggle
                  enabled={!!m.enabled}
                  onChange={val => toggle(m.key, val)}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const TIMEZONES = [
  { offset: -12, label: 'UTC-12' },
  { offset: -11, label: 'UTC-11' },
  { offset: -10, label: 'UTC-10 — Hawái' },
  { offset:  -9, label: 'UTC-9  — Alaska' },
  { offset:  -8, label: 'UTC-8  — Baja California (Tijuana)' },
  { offset:  -7, label: 'UTC-7  — Sonora / Chihuahua' },
  { offset:  -6, label: 'UTC-6  — Centro México (CDMX, GDL, MTY)' },
  { offset:  -5, label: 'UTC-5  — Quintana Roo (Cancún) / Colombia' },
  { offset:  -4, label: 'UTC-4  — Venezuela / Bolivia' },
  { offset:  -3, label: 'UTC-3  — Argentina / Brasil (Brasilia)' },
  { offset:  -2, label: 'UTC-2' },
  { offset:  -1, label: 'UTC-1' },
  { offset:   0, label: 'UTC+0  — Londres' },
  { offset:  +1, label: 'UTC+1  — Madrid / París' },
  { offset:  +2, label: 'UTC+2  — Berlín / Cairo' },
]

// ── Zona horaria (guardada en DB por empresa) ─────────────────────
/* ── El aparato de cobro de la unidad ─────────────────────────────────────
   Hasta sep-2026 esto se capturaba con un UPDATE directo a la base: hacía
   falta alguien con acceso a SQL y no quedaba rastro de quién ni cuándo.
   Ver COBRO-FACIAL.md → Pero NO va en columnas de `clients`. */
function LectorDeCobro({ clientId, metodoActivo }) {
  const [datos, setDatos] = useState(VACIO)
  const [guardado, setGuardado] = useState(null)   // null = todavía no se sabe
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)

  const cargar = () => api.get('/cobro/dispositivos', { params: { client_id: clientId } })
    .then(r => {
      setGuardado(r.data || false)
      /* La contraseña NO vuelve del servidor a propósito: el campo queda vacío,
         y vacío significa "no la cambies". */
      setDatos(r.data ? { ...r.data, clave: '' } : VACIO)
    })
    .catch(e => setError(e.response?.data?.error || 'No se pudo leer el lector'))

  /* 🔑 Se monta con `key={clientId}`, así que al cambiar de empresa React lo
     reinicia y el estado no arrastra lo de la anterior — la misma regla que
     `useUnidad`, sin resetear a mano. */
  useEffect(() => { if (clientId) cargar() }, [clientId])

  const guardar = async (e) => {
    e.preventDefault()
    setOcupado(true); setError('')
    try {
      await api.put('/cobro/dispositivos', { ...datos, client_id: clientId })
      await cargar()
    } catch (err) { setError(err.response?.data?.error || 'No se pudo guardar') }
    finally { setOcupado(false) }
  }

  const darDeBaja = async () => {
    if (!confirm('¿Dar de baja el lector? La terminal dejará de cobrar por aparato.')) return
    setOcupado(true); setError('')
    try {
      await api.delete(`/cobro/dispositivos/${guardado.id}`, { params: { client_id: clientId } })
      await cargar()
    } catch (err) { setError(err.response?.data?.error || 'No se pudo dar de baja') }
    finally { setOcupado(false) }
  }

  const campo = (k) => ({
    value: datos[k] ?? '',
    onChange: e => setDatos(d => ({ ...d, [k]: e.target.value })),
    className: 'border rounded-lg px-3 py-2 text-sm w-full focus:outline-none focus:ring-2 focus:ring-primary',
    disabled: ocupado,
  })

  // null = todavía no se sabe: no se pinta "sin lector" mientras carga
  if (guardado === null && !error) return null

  return (
    <div className="mt-8 bg-white rounded-xl shadow-sm border border-gray-100 p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-semibold text-gray-800">🖥️ Terminal biométrica</h3>
        {guardado && <span className="text-xs text-emerald-600 font-medium">Dado de alta</span>}
      </div>
      <p className="text-sm text-gray-500 mt-1">
        A qué aparato le habla el puente instalado en la terminal.
      </p>

      {/* 🚨 Configurar el lector NO lo enciende: con el método apagado el
          Scanner ni siquiera muestra la pestaña. Decirlo aquí evita el
          "ya lo configuré y no pasa nada". */}
      {!metodoActivo && (
        <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
          El método <b>Terminal biométrica</b> está deshabilitado arriba, así que
          este lector todavía no se va a usar.
        </p>
      )}

      <form onSubmit={guardar} className="mt-4 grid grid-cols-2 gap-3">
        <label className="col-span-2 sm:col-span-1">
          <span className="text-xs text-gray-500 block mb-1">Dirección del lector</span>
          <input {...campo('ip')} placeholder="192.168.1.50" autoComplete="off" />
        </label>
        <label>
          <span className="text-xs text-gray-500 block mb-1">Puerto</span>
          <input {...campo('puerto')} inputMode="numeric" placeholder="80" />
        </label>
        <label>
          <span className="text-xs text-gray-500 block mb-1">Usuario del aparato</span>
          <input {...campo('usuario')} autoComplete="off" />
        </label>
        <label className="col-span-2 sm:col-span-1">
          <span className="text-xs text-gray-500 block mb-1">Contraseña del aparato</span>
          <input {...campo('clave')} type="password" autoComplete="new-password"
            placeholder={guardado?.tiene_clave ? 'Guardada — vacío no la cambia' : 'Requerida'} />
        </label>
        <label>
          <span className="text-xs text-gray-500 block mb-1">Con qué cobra</span>
          <select {...campo('minors')} value={modalidadDe(datos.minors)?.valor ?? datos.minors}>
            {MODALIDADES.map(m => <option key={m.valor} value={m.valor}>{m.etiqueta}</option>)}
            {/* Un valor tecleado a mano antes del selector: se conserva, no se pisa. */}
            {!modalidadDe(datos.minors) && (
              <option value={datos.minors}>Personalizado ({datos.minors})</option>
            )}
          </select>
        </label>

        {error && <p className="col-span-2 text-sm text-danger">{error}</p>}

        <div className="col-span-2 flex items-center gap-3 mt-1">
          <button type="submit" disabled={ocupado}
            className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40">
            {ocupado ? 'Guardando...' : guardado ? 'Guardar cambios' : 'Dar de alta'}
          </button>
          {guardado && (
            <button type="button" onClick={darDeBaja} disabled={ocupado}
              className="text-sm text-danger hover:underline disabled:opacity-40">
              Dar de baja
            </button>
          )}
        </div>
      </form>
    </div>
  )
}

function TimezoneSettings({ clientId }) {
  const [offset, setOffset]   = useState(null)
  const [saving, setSaving]   = useState(false)

  const { unidad } = useUnidad(clientId)
  useEffect(() => { if (unidad) setOffset(unidad.offsetHorario) }, [unidad])

  const save = async (val) => {
    setSaving(true)
    try {
      await api.put(`/clients/${clientId}/settings`, { timezone_offset: Number(val) })
      setOffset(Number(val))
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { setSaving(false) }
  }

  if (offset === null) return null

  return (
    <div className="mt-8">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-gray-800">Zona horaria</h2>
        <p className="text-sm text-gray-500 mt-0.5">
          Define la hora local para detectar el servicio activo al escanear.
        </p>
      </div>

      <div className="flex items-center gap-4 bg-white rounded-xl shadow-sm border-2 border-gray-100 p-5">
        <div className="text-4xl w-14 h-14 flex items-center justify-center rounded-xl bg-gray-100 shrink-0">
          🕐
        </div>
        <div className="flex-1">
          <div className="font-semibold text-gray-800 mb-1">Zona horaria de la empresa</div>
          <select
            value={offset}
            onChange={e => save(e.target.value)}
            disabled={saving}
            className="w-full border rounded px-2 py-1 text-sm text-gray-700 disabled:opacity-50"
          >
            {TIMEZONES.map(tz => (
              <option key={tz.offset} value={tz.offset}>{tz.label}</option>
            ))}
          </select>
        </div>
        {saving && <span className="text-xs text-gray-400 shrink-0">Guardando...</span>}
      </div>
    </div>
  )
}

// ── Impresión silenciosa (guardado en DB por empresa) ─────────────
/* Todo lo de impresión de ESTA unidad. Antes estaba partido: la impresión
   silenciosa aquí y el formato de ticket + modo de cocina en el modal de
   Clientes, que es la pantalla de ALTA. Ver CLAUDE.md → ¿Clientes o Configuración?. */
function PrintSettings({ clientId }) {
  const [silent, setSilent]   = useState(null)  // null = cargando
  const [ticket, setTicket]   = useState(null)  // ¿se entrega ticket al cobrar?
  const [saving, setSaving]   = useState(false)
  const [esHospital, setEsHospital] = useState(false)
  const [cocina, setCocina] = useState({ ticket_template: 'auto', kitchen_print_mode: 'thermal' })
  const [msg, setMsg] = useState('')

  const { unidad } = useUnidad(clientId)
  useEffect(() => {
    if (!unidad) return
    setSilent(unidad.impresionSilenciosa)
    setTicket(unidad.imprimeTicket)
    setEsHospital(unidad.esHospital)
    setCocina({
      ticket_template: unidad.ticketTemplate,
      kitchen_print_mode: unidad.modoImpresion,
    })
  }, [unidad])

  /* Apagado, el Scanner no imprime, no conecta QZ y no muestra su aviso.
     Demo Company A tiene térmica pero la usa para retail, no para el comedor. */
  const toggleTicket = async (val) => {
    setSaving(true)
    try {
      await api.put(`/clients/${clientId}/settings`, { print_ticket: val ? 1 : 0 })
      setTicket(val)
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { setSaving(false) }
  }

  const toggle = async (val) => {
    setSaving(true)
    try {
      await api.put(`/clients/${clientId}/settings`, { silent_print: val ? 1 : 0 })
      setSilent(val)
    } catch (e) { alert(e.response?.data?.error || 'Error al guardar') }
    finally { setSaving(false) }
  }

  // Se guarda al cambiar: son dos desplegables, no vale un botón aparte.
  const guardarCocina = async (patch) => {
    const nuevo = { ...cocina, ...patch }
    setCocina(nuevo); setMsg('')
    try {
      await api.put(`/clients/${clientId}/settings`, { cocina: nuevo })
      setMsg('Guardado')
    } catch (e) { setMsg(e.response?.data?.error || 'No se pudo guardar') }
  }

  if (silent === null) return null

  return (
    <div className="mt-8">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-gray-800">Impresión</h2>
        <p className="text-sm text-gray-500 mt-0.5">
          Aplica a todas las terminales de esta empresa de forma inmediata.
        </p>
      </div>

      <div className={`flex items-center gap-4 bg-white rounded-xl shadow-sm border-2 p-5 transition-all mb-4
        ${ticket ? 'border-primary-200 bg-primary-50/30' : 'border-gray-100'}`}>
        <div className={`text-4xl w-14 h-14 flex items-center justify-center rounded-xl shrink-0
          ${ticket ? 'bg-primary-100' : 'bg-gray-100'}`}>
          🧾
        </div>
        <div className="flex-1">
          <div className="font-semibold text-gray-800">Ticket al cobrar</div>
          <div className="text-sm text-gray-500 mt-0.5">
            {ticket
              ? 'Cada cobro aprobado imprime su ticket.'
              : 'No se imprime nada al cobrar. El Scanner tampoco pide QZ Tray.'}
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className={`text-xs font-medium ${saving ? 'text-gray-400' : ticket ? 'text-primary' : 'text-gray-400'}`}>
            {saving ? '...' : ticket ? 'Activado' : 'Desactivado'}
          </span>
          <Toggle enabled={!!ticket} onChange={toggleTicket} />
        </div>
      </div>

      <div className={`flex items-center gap-4 bg-white rounded-xl shadow-sm border-2 p-5 transition-all
        ${!ticket ? 'opacity-50' : ''} ${silent ? 'border-primary-200 bg-primary-50/30' : 'border-gray-100'}`}>
        <div className={`text-4xl w-14 h-14 flex items-center justify-center rounded-xl shrink-0
          ${silent ? 'bg-primary-100' : 'bg-gray-100'}`}>
          🖨️
        </div>
        <div className="flex-1">
          <div className="font-semibold text-gray-800">Impresión Rápida</div>
          <div className="text-sm text-gray-500 mt-0.5">
            {silent
              ? 'Imprime directo sin diálogo. Requiere QZ Tray instalado en cada terminal.'
              : 'Muestra el diálogo del navegador antes de imprimir.'}
          </div>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className={`text-xs font-medium ${saving ? 'text-gray-400' : silent ? 'text-primary' : 'text-gray-400'}`}>
            {saving ? '...' : silent ? 'Activada' : 'Desactivada'}
          </span>
          <Toggle enabled={!!silent} onChange={toggle} disabled={!ticket} />
        </div>
      </div>

      {/* Solo hospital: son ajustes de la pantalla de Cocina */}
      {esHospital && (
        <div className="bg-white rounded-xl shadow p-5 mt-4">
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="text-sm font-semibold text-gray-700">Cocina</h3>
            {msg && <span className="text-xs text-gray-500">{msg}</span>}
          </div>

          <label className="text-xs text-gray-600 block mb-0.5">Cómo imprime</label>
          <select value={cocina.kitchen_print_mode}
            onChange={e => guardarCocina({ kitchen_print_mode: e.target.value })}
            className="w-full border rounded px-2 py-1.5 text-sm">
            <option value="thermal">🧾 Ticket térmico (QZ Tray, 80 mm)</option>
            <option value="label">🏷️ Etiquetas 3×5 (impresora normal)</option>
          </select>
          <p className="text-[11px] text-gray-400 mt-0.5 mb-3">
            Con etiquetas no hace falta QZ Tray: Cocina deja de pedirlo y de avisar que falta.
          </p>

          <label className="text-xs text-gray-600 block mb-0.5">Formato del ticket</label>
          <select value={cocina.ticket_template}
            onChange={e => guardarCocina({ ticket_template: e.target.value })}
            className="w-full border rounded px-2 py-1.5 text-sm">
            {Object.entries(TICKET_TEMPLATES).map(([key, t]) => (
              <option key={key} value={key}>{t.label}</option>
            ))}
          </select>
          <p className="text-[11px] text-gray-400 mt-0.5">
            «Automático» lo deduce del contenido de la comanda.
          </p>
        </div>
      )}
    </div>
  )
}

/* Cargo automático al confirmar el censo: qué servicio nace con cada comanda.
   Solo hospital. Los servicios salen del catálogo de la unidad, no de una lista
   fija: el catálogo cambia por contrato. Ver CLAUDE.md → Cargo automático. */
function CargoAutomatico({ clientId }) {
  const [cfg, setCfg] = useState(null)
  // «Opciones avanzadas» (las de Demo Company C) plegadas por defecto en formato simple
  const [mostrarAvanzadas, setMostrarAvanzadas] = useState(false)
  // Servicios guardados que ya no existen en el catálogo y se quitaron al cargar (para avisarlo)
  const [quitados, setQuitados] = useState({ base: '', otros: [] })
  const [servicios, setServicios] = useState([])
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  /* Los JSON del mapa los teclea un humano aquí mismo: si se corrompen, la
     pantalla tiene que seguir abriendo para poder corregirlos (los parsea
     utils/unidad.js, con prueba). */
  const { unidad } = useUnidad(clientId)
  useEffect(() => {
    if (!unidad?.esHospital) { setCfg(null); return }
    const activos = (unidad.services || []).filter(s => s.service_active !== 0)
    setServicios(activos)
    setMostrarAvanzadas(false)
    /* Los servicios se guardan por NOMBRE: si uno se renombró o se dio de baja, lo guardado
       ya no está en el catálogo. La lista ofrece SOLO lo que existe hoy, así que lo viejo se
       quita al cargar (y se avisa); al guardar la base queda limpia. Ver BACKLOG U18. */
    const { cfg: limpio, quitados: q } = limpiarHuerfanos({
      auto_charge: unidad.autoCargo,
      charge_base_service: unidad.charge_base_service || '',
      charge_colacion_service: unidad.charge_colacion_service || '',
      charge_double_areas: unidad.areasDobles,
      charge_bulk_map: unidad.bulkMap,
      charge_extras_map: unidad.extrasMap,
      week_mode: unidad.modoSemana === 'mes' ? 'mes' : 'lunes',
      report_brand: unidad.marcaReporte,
    }, activos)
    setCfg(limpio)
    setQuitados(q)
  }, [unidad])

  const guardar = async () => {
    setSaving(true); setMsg('')
    try {
      await api.put(`/clients/${clientId}/settings`, {
        billing: cfg, week_mode: cfg.week_mode, report_brand: cfg.report_brand,
      })
      setMsg('Guardado')
    } catch (e) { setMsg(e.response?.data?.error || 'No se pudo guardar') }
    finally { setSaving(false) }
  }

  if (!cfg) return null

  /* 🔑 La vista la decide el FORMATO de la unidad (utils/facturacion.js): el simple
     —un solo servicio por charola— ve solo lo común; el detallado (Demo Company C) lo ve
     todo, como siempre. Lo avanzado NO se quita, se pliega: colaciones y servicios
     por cantidad sirven en cualquier hospital. Al guardar se manda `cfg` COMPLETO,
     así que lo plegado conserva su valor. */
  const reducida = esVistaReducida(unidad)
  const avanzadasConValores = tieneAvanzadas(cfg)
  const sinServicioBase = faltaServicioBase(cfg)
  const opciones = servicios.map(s => (
    <option key={s.service_type_id} value={s.service_name}>
      {s.service_name} — ${Number(s.service_price).toFixed(2)}
    </option>
  ))

  return (
    <div className="bg-white rounded-xl shadow p-5 mb-5">
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-800">Cargo automático</h2>
          <p className="text-xs text-gray-400 mt-0.5 max-w-md">
            {textoCargoAutomatico(reducida)}
          </p>
        </div>
        <Toggle enabled={cfg.auto_charge} onChange={v => setCfg({ ...cfg, auto_charge: v })} />
      </div>

      {cfg.auto_charge && (
        <div className="mt-4 space-y-3">
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Servicio base de cada comanda</label>
            <select value={cfg.charge_base_service}
              onChange={e => setCfg({ ...cfg, charge_base_service: e.target.value })}
              className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— Ninguno —</option>
              {opciones}
            </select>
            {/* Un solo servicio para todos los tiempos (desayuno, comida y cena): el cobro es
                uno y los tiempos solo delimitan cuándo se captura. */}
            {/* Un servicio base guardado que ya no existe se quita al cargar (limpiarHuerfanos) y
                queda como «ninguno»: este es el único aviso, sin ruido extra sobre el nombre viejo. */}
            {sinServicioBase && (
              <p className="text-xs text-red-600 mt-1">
                ⚠️ Sin servicio base no se cobra nada: cada charola quedará «sin asignar» y se
                facturará de menos.
              </p>
            )}
            {!reducida && (
              <p className="text-[11px] text-gray-400 mt-0.5">
                Con <strong>doble charola</strong> se cobra ×2: son dos charolas completas.
              </p>
            )}
          </div>

          {reducida && (
            <button type="button" onClick={() => setMostrarAvanzadas(v => !v)}
              aria-expanded={mostrarAvanzadas}
              className="text-xs font-medium text-gray-500 hover:text-gray-700 flex items-center gap-1.5">
              <span className="w-3">{mostrarAvanzadas ? '▾' : '▸'}</span>
              Opciones avanzadas
              {avanzadasConValores && !mostrarAvanzadas && (
                <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 rounded px-1.5 py-0.5">
                  con valores configurados
                </span>
              )}
            </button>
          )}

          {quitados.otros.length > 0 && (
            <p className="text-[11px] text-amber-700">
              Se quitaron referencias a servicios que ya no existen en el catálogo:{' '}
              {quitados.otros.map(n => `«${n}»`).join(', ')}. Se aplica al guardar.
            </p>
          )}

          {(!reducida || mostrarAvanzadas) && (
          <div className="space-y-3">

          {/* Las colaciones se piden por cantidad y por área; el cargo va con
              qty = la cantidad (16 colaciones × su precio). */}
          <div>
            <label className="text-xs text-gray-600 block mb-0.5">Servicio de las colaciones</label>
            <select value={cfg.charge_colacion_service}
              onChange={e => setCfg({ ...cfg, charge_colacion_service: e.target.value })}
              className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— Ninguno —</option>
              {opciones}
            </select>
            <p className="text-[11px] text-gray-400 mt-0.5">
              Sin servicio, la colación se registra igual y queda <em>sin asignar</em>.
            </p>
          </div>

          {/* Pediatría: una charola al paciente y otra al acompañante. Nadie la
              marca comanda por comanda porque la operación ya lo sabe, pero se
              factura Y se envía doble — de ahí que afecte también la recepción. */}
          <div>
            <label className="text-xs text-gray-600 block mb-1">Áreas que siempre van dobles</label>
            <div className="flex flex-wrap gap-1.5">
              {AREAS.map(a => {
                const on = cfg.charge_double_areas.includes(a)
                return (
                  <button key={a} type="button"
                    onClick={() => setCfg({
                      ...cfg,
                      charge_double_areas: on
                        ? cfg.charge_double_areas.filter(x => x !== a)
                        : [...cfg.charge_double_areas, a],
                    })}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors
                      ${on ? 'bg-amber-100 border-amber-300 text-amber-800 font-medium'
                           : 'bg-white border-gray-200 text-gray-500'}`}>
                    {a}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-400 mt-1">
              Cobran <strong>2 charolas</strong> por comanda sin que nadie las marque, y así se
              cuentan también en la recepción.
            </p>
          </div>

          {/* Un servicio por concepto: pueden facturar distinto (Hermano Félix
              está documentado a $100 y los residentes a $74). Sin precio en el
              código — el catálogo cambia por contrato. */}
          <div>
            <label className="text-xs text-gray-600 block mb-1">Servicios adicionales por cantidad</label>
            <div className="space-y-1.5">
              {CONCEPTOS_BULK.map(c => (
                <div key={c} className="flex items-center gap-2">
                  <span className="text-xs text-gray-600 w-32 shrink-0">{c}</span>
                  <select value={cfg.charge_bulk_map[c] || ''}
                    onChange={e => setCfg({
                      ...cfg,
                      charge_bulk_map: { ...cfg.charge_bulk_map, [c]: e.target.value },
                    })}
                    className="flex-1 border rounded px-2 py-1 text-sm">
                    <option value="">— No cobra —</option>
                    {opciones}
                  </select>
                </div>
              ))}
            </div>
          </div>

          {/* Un servicio POR CADA extra: proteína $35, carbohidrato $5… Varios
              extras pueden apuntar al mismo servicio; ahí se agrupan y suman. */}
          <div>
            <label className="text-xs text-gray-600 block mb-1">Qué cobra cada porción doble</label>
            <div className="space-y-1.5">
              {EXTRAS.map(op => (
                <div key={op.value} className="flex items-center gap-2">
                  <span className="text-xs text-gray-600 w-32 capitalize shrink-0">{op.label}</span>
                  <select value={cfg.charge_extras_map[op.value] || ''}
                    onChange={e => setCfg({
                      ...cfg,
                      charge_extras_map: { ...cfg.charge_extras_map, [op.value]: e.target.value },
                    })}
                    className="flex-1 border rounded px-2 py-1 text-sm">
                    <option value="">— No se cobra —</option>
                    {opciones}
                  </select>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-gray-400 mt-1">
              Varias porciones con el mismo servicio se agrupan en un solo renglón con su cantidad.
            </p>
          </div>
          </div>
          )}
        </div>
      )}

      {/* Identidad visual del Excel que recibe el cliente: logo y paleta. */}
      <div className="mt-4 pt-4 border-t">
        <label className="text-xs text-gray-600 block mb-0.5">Identidad de sus reportes</label>
        <select value={cfg.report_brand}
          onChange={e => setCfg({ ...cfg, report_brand: e.target.value })}
          className="w-full border rounded px-2 py-1.5 text-sm">
          <option value="operador">CafeteriaMS (default)</option>
          <option value="demo-c">Hospital Demo C</option>
        </select>
        <p className="text-[11px] text-gray-400 mt-0.5">
          Logo y colores del Excel. La razón social del operador se conserva siempre.
        </p>
      </div>

      {/* Cómo parte el mes el entregable semanal de conciliación. Va aquí y no
          en Clientes porque lo administra quien factura. */}
      <div className="mt-4 pt-4 border-t">
        <label className="text-xs text-gray-600 block mb-0.5">Semanas del reporte de conciliación</label>
        <select value={cfg.week_mode}
          onChange={e => setCfg({ ...cfg, week_mode: e.target.value })}
          className="w-full border rounded px-2 py-1.5 text-sm">
          <option value="lunes">Lunes a domingo (recortadas al mes)</option>
          <option value="mes">Bloques del mes: 1-7, 8-14, 15-21, 22-fin</option>
        </select>
        <p className="text-[11px] text-gray-400 mt-0.5">
          En los dos casos la suma de las semanas da exactamente el mes.
        </p>
      </div>

      <div className="flex items-center justify-end gap-3 mt-4">
        {msg && <span className="text-xs text-gray-500">{msg}</span>}
        <button onClick={guardar} disabled={saving}
          className="bg-primary text-white px-4 py-1.5 rounded-lg text-sm font-medium disabled:opacity-40">
          {saving ? 'Guardando...' : 'Guardar'}
        </button>
      </div>
    </div>
  )
}

/* Horarios de servicio: solo en unidades HOSPITAL. Se piden por separado porque
   el listado de clientes no trae las ventanas. */
function HorariosDeUnidad({ clientId }) {
  const [windows, setWindows] = useState(null)
  const { unidad } = useUnidad(clientId)
  const aplica = !!unidad?.esHospital

  /* Al guardar solo se recargan las VENTANAS: la fila del cliente no cambia,
     así que no hay por qué volver a pedirla. */
  const cargarVentanas = useCallback(() => {
    if (!aplica) return
    api.get('/comandas/windows', { params: { client_id: clientId } })
      .then(w => setWindows(w.data))
      .catch(() => setWindows(null))
  }, [clientId, aplica])
  useEffect(() => { cargarVentanas() }, [cargarVentanas])

  if (!aplica || !windows) return null
  return <HorariosServicio windows={windows} clientId={clientId} onSaved={cargarVentanas} />
}

export default function Configuracion() {
  const { session } = useAuth()
  const [selectedId, setSelectedId] = useState(null)
  const [selectedName, setSelectedName] = useState('')
  const [tab, setTab]   = useState('cobro')
  // Sube desde CompanyMethods: el lector avisa si el método está apagado
  const [metodos, setMetodos] = useState(null)

  const esAdmin = session.role === 'super_admin'
  const emp = useEmpresaDePantalla()   // elegir empresa ≠ ser administrador (la pestaña Servicios sigue siendo solo del operador)
  const { clients } = useClients({ habilitado: emp.puedeElegir })

  useEffect(() => {
    if (esAdmin) return
    // La empresa del token, o —en una cuenta de empresas asignadas— la que eligió
    setSelectedId(Number(emp.inicial) || session.client_id)
    setSelectedName(emp.nombre)
  }, [esAdmin, emp.inicial, emp.nombre, session.client_id])

  /* Tipo de unidad: decide qué pestañas aplican. Cada sección pide su config
     con el mismo hook y `pedirUnidad` comparte la petición en vuelo, así que
     las cinco llamadas de esta pantalla son UN viaje. */
  const { unidad } = useUnidad(selectedId)
  const esHospital = !!unidad?.esHospital
  const TABS = [
    { id: 'cobro',       label: '🔢 Cobro',       aplica: true },
    { id: 'impresion',   label: '🖨️ Impresión',   aplica: true },
    { id: 'horarios',    label: '🕐 Horarios',    aplica: true },
    /* 🚨 Solo el operador. Los endpoints siguen siendo `adminOnly`: consolidar la
       pantalla NO amplía quién contrata servicios. Ver BACKLOG §6.10. */
    { id: 'servicios',   label: '📋 Servicios',   aplica: esAdmin },
    { id: 'facturacion', label: '💵 Facturación', aplica: esHospital },
  ].filter(t => t.aplica)
  // Si la pestaña activa deja de aplicar (cambio de empresa), cae en la primera.
  const tabActiva = TABS.some(t => t.id === tab) ? tab : TABS[0].id

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">Configuración</h1>
        <p className="text-gray-500 text-sm mt-1">Ajustes de operación de cada unidad.</p>
      </div>

      {/* Selector de empresa con buscador (super_admin: todas · empresas asignadas: las suyas) */}
      {emp.puedeElegir && (
        <div className="mb-6 max-w-sm">
          <label className="text-xs text-gray-500 block mb-1">Empresa</label>
          <ClientSearchSelect
            clients={clients}
            value={selectedId}
            onChange={c => emp.cambiar(c, x => { setSelectedId(x.id); setSelectedName(x.name) })}
          />
        </div>
      )}

      {!selectedId && session.role === 'super_admin' && (
        <div className="text-center text-gray-400 py-12 bg-white rounded-xl shadow-sm border border-gray-100">
          Busca y selecciona una empresa para configurar
        </div>
      )}

      {selectedId && (
        <>
          {emp.puedeElegir && selectedName && (
            <h2 className="text-lg font-semibold text-gray-700 mb-4">🏢 {selectedName}</h2>
          )}

          {/* Pestañas. Cada una monta SOLO su sección: así una unidad no pide
              la configuración de las cuatro al abrir la pantalla. */}
          {/* Cada pestaña monta SOLO su sección: así una unidad no pide la
              configuración de las cuatro al abrir la pantalla. */}
          <Pestanas opciones={TABS} activa={tabActiva} onCambio={setTab} />

          {/* 🔒 Un rol de solo consulta VE la configuración pero no la cambia: el <fieldset disabled> apaga
              todos los controles de las pestañas (interruptores, campos y «Guardar») sin tocar cada sección.
              Las pestañas quedan FUERA para poder navegar. `contents` evita que el fieldset altere el diseño.
              El servidor lo rechaza igual (403); esto evita ofrecer controles que fallan. */}
          <fieldset disabled={emp.soloLectura} className="contents">
          {tabActiva === 'cobro' && (
            <>
              <CompanyMethods clientId={selectedId} clientName={null} onMetodos={setMetodos} />
              {/* Va DESPUÉS de los métodos: primero se decide si la unidad
                  cobra por aparato, y luego a cuál. */}
              <LectorDeCobro
                key={selectedId}
                clientId={selectedId}
                metodoActivo={!!metodos?.find(m => m.key === 'external_device')?.enabled} />
            </>
          )}
          {tabActiva === 'impresion' && <PrintSettings clientId={selectedId} />}
          {tabActiva === 'horarios' && (
            <>
              <TimezoneSettings clientId={selectedId} />
              {/* Va DESPUÉS de la zona horaria: las ventanas se evalúan en la
                  zona de la unidad, así que se configuran en ese orden. */}
              <HorariosDeUnidad clientId={selectedId} />
            </>
          )}
          {tabActiva === 'servicios'   && <ServiciosContratados clientId={selectedId} />}
          {tabActiva === 'facturacion' && <CargoAutomatico clientId={selectedId} />}
          </fieldset>
        </>
      )}

    </div>
  )
}
