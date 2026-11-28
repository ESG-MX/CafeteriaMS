import { useState, useEffect, useCallback } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import { COMANDA_PROFILES } from '../config/comandaProfiles'
import FirmaCanvas from '../components/FirmaCanvas'
import useCerrarConEsc from '../hooks/useCerrarConEsc'
import { encolar, pendientes, sincronizar } from '../utils/colaEntregas'
import { imprimirComprobante, imprimirComprobantes } from '../utils/comprobanteEntrega'

const AREAS = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'department')?.options || []
const MEALS = [
  ['desayuno', 'Desayuno'], ['comida', 'Comida'], ['cena', 'Cena'],
  ['colacion_matutina', 'Colación matutina'], ['colacion_vespertina', 'Colación vespertina'],
]
const hoy = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const Cifra = ({ label, valor, tono = 'text-navy-900' }) => (
  <div className="bg-gray-50 rounded-lg px-3 py-2 text-center">
    <div className={`text-2xl font-bold ${tono}`}>{valor}</div>
    <div className="text-[11px] text-gray-500 uppercase tracking-wide">{label}</div>
  </div>
)

export default function Recepcion() {
  const { session } = useAuth()
  const clientId = session?.client_id

  const [date, setDate] = useState(hoy())
  const [meal, setMeal] = useState('desayuno')
  const [area, setArea] = useState('')
  const [resumen, setResumen] = useState(null)   // null = todavía no se sabe

  const [modo, setModo] = useState(null)         // null | 'todas' | 'diferencia'
  const [recibidas, setRecibidas] = useState('')
  const [motivo, setMotivo] = useState('')
  const [nombre, setNombre] = useState('')
  const [notas, setNotas] = useState('')
  const [firma, setFirma] = useState('')

  const [error, setError] = useState('')
  const [ok, setOk] = useState('')
  const [saving, setSaving] = useState(false)
  const [enCola, setEnCola] = useState(0)
  const [dia, setDia] = useState([])

  const subir = useCallback((entrega) => api.post('/entregas', entrega), [])
  const refrescarCola = useCallback(async () => {
    try { setEnCola((await pendientes()).length) } catch { /* sin IndexedDB */ }
  }, [])

  const sincronizarCola = useCallback(async () => {
    try {
      const { subidas, quedan } = await sincronizar(subir)
      setEnCola(quedan)
      if (subidas) setOk(`Se subieron ${subidas} entrega(s) que estaban pendientes`)
    } catch { /* sigue sin red */ }
  }, [subir])

  // Al volver la conexión se sube lo pendiente sin que nadie tenga que pedirlo.
  useEffect(() => {
    refrescarCola(); sincronizarCola()
    window.addEventListener('online', sincronizarCola)
    return () => window.removeEventListener('online', sincronizarCola)
  }, [refrescarCola, sincronizarCola])

  const cargarDia = useCallback(() => {
    if (!clientId) return
    api.get('/entregas', { params: { client_id: clientId, date } })
      .then(r => setDia(r.data)).catch(() => setDia([]))
  }, [clientId, date])
  useEffect(() => { cargarDia() }, [cargarDia])

  // Las tres cifras del área+turno. Se piden al elegir área.
  useEffect(() => {
    setResumen(null); setModo(null); setError(''); setOk('')
    if (!area || !clientId) return
    api.get('/entregas/resumen', { params: { client_id: clientId, date, meal, department: area } })
      .then(r => setResumen(r.data))
      .catch(e => setError(e.response?.data?.error || 'No se pudo consultar'))
  }, [area, meal, date, clientId])

  const limpiar = () => {
    setModo(null); setRecibidas(''); setMotivo(''); setNombre(''); setNotas(''); setFirma('')
  }

  const registrar = async (e) => {
    e.preventDefault()
    setError(''); setOk('')
    if (!modo) return setError('Indica si se recibieron todas o hubo diferencia')
    if (modo === 'diferencia' && (recibidas === '' || !motivo.trim()))
      return setError('Escribe cuántas llegaron y el motivo')
    if (nombre.trim().length < 3) return setError('Falta el nombre de quien recibe')
    if (!firma) return setError('Falta la firma')

    const entrega = {
      client_id: clientId, date, meal, department: area,
      received: modo === 'todas' ? resumen.sent : Number(recibidas),
      reason: modo === 'todas' ? null : motivo.trim(),
      received_by: nombre.trim(), notes: notas.trim() || null, signature: firma,
      // Reloj del DISPOSITIVO: con captura sin conexión el servidor no puede
      // sellar el momento de la firma. Es informativo; el sello real es al subir.
      signed_at: new Date().toISOString(),
    }

    setSaving(true)
    try {
      await subir(entrega)
      setOk(`Recibido por ${entrega.received_by}`)
      limpiar(); setArea(''); cargarDia()
    } catch (err) {
      const status = err?.response?.status
      if (status >= 400 && status < 500) {
        setError(err.response?.data?.error || 'No se pudo registrar')
      } else {
        // Sin red: se guarda y se sube sola cuando vuelva.
        await encolar(entrega)
        await refrescarCola()
        setOk('Sin conexión: la entrega quedó guardada y se subirá sola')
        limpiar(); setArea('')
      }
    } finally { setSaving(false) }
  }

  /* El comprobante: las tres cifras + quién firmó + la firma. La imagen se pide
     aparte del listado porque son cientos de KB que casi nunca se miran. */
  const [comprobante, setComprobante] = useState(null)
  useCerrarConEsc(() => setComprobante(null), !!comprobante)
  const verFirma = async (e) => {
    setComprobante({ ...e, signature: null, cargando: true })
    try {
      const { data } = await api.get(`/entregas/${e.id}/firma`, { params: { client_id: clientId } })
      setComprobante({ ...e, signature: data.signature, cargando: false })
    } catch (err) {
      setComprobante({ ...e, cargando: false, error: err.response?.data?.error || 'No se pudo cargar la firma' })
    }
  }

  /* Todas las firmas del día en paralelo. Se piden aquí y no en el listado
     porque son cientos de KB que solo hacen falta al generar el PDF. */
  const [bajando, setBajando] = useState(false)
  const todosLosComprobantes = async () => {
    setBajando(true)
    try {
      const firmas = {}
      await Promise.all(dia.map(async (e) => {
        try {
          const { data } = await api.get(`/entregas/${e.id}/firma`, { params: { client_id: clientId } })
          firmas[e.id] = data.signature
        } catch { /* una firma que falte no debe impedir el resto del documento */ }
      }))
      imprimirComprobantes(dia, { cliente: session?.client_name, firmas })
    } finally { setBajando(false) }
  }

  const yaFirmada = resumen?.recibida

  return (
    <div>
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-800">Recepción de charolas</h1>
          <p className="text-xs text-gray-400">Una firma por área al terminar su entrega.</p>
        </div>
        {/* Lo pendiente SE VE: dar por guardado lo que no salió es peor que no capturarlo. */}
        {enCola > 0 && (
          <button onClick={sincronizarCola}
            className="bg-amber-100 border border-amber-300 text-amber-800 rounded-lg px-3 py-1.5 text-xs">
            ⏳ {enCola} sin subir · Reintentar
          </button>
        )}
      </div>

      <div className="grid lg:grid-cols-3 gap-5">
        <form onSubmit={registrar} className="bg-white rounded-xl shadow p-5 lg:col-span-2">
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Fecha</label>
              <input type="date" value={date} onChange={e => setDate(e.target.value)}
                className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
            </div>
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Turno</label>
              <select value={meal} onChange={e => setMeal(e.target.value)}
                className="w-full border rounded-lg px-2 py-1.5 text-sm">
                {MEALS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </div>
            <div>
              <label className="text-xs text-gray-600 block mb-0.5">Área</label>
              <select value={area} onChange={e => setArea(e.target.value)}
                className="w-full border rounded-lg px-2 py-1.5 text-sm">
                <option value="">Selecciona...</option>
                {AREAS.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </div>
          </div>

          {error && <p className="text-danger text-xs mt-3">{error}</p>}
          {ok && <p className="text-green-700 text-xs mt-3">✅ {ok}</p>}

          {area && resumen && (
            <>
              <div className="grid grid-cols-3 gap-2 mt-4">
                <Cifra label="Pacientes" valor={resumen.patients}/>
                <Cifra label="Enviadas" valor={resumen.sent} tono="text-primary"/>
                <Cifra label="Recibidas" valor={yaFirmada ? yaFirmada.received : '—'}/>
              </div>

              {/* enviadas < pacientes NO es error: hay ayunos, cirugías y altas.
                  Se informa sin marcarlo en rojo — un aviso que sale a diario
                  deja de leerse y se lleva por delante los que sí importan. */}
              {resumen.sent < resumen.patients && !yaFirmada && (
                <p className="text-[11px] text-gray-500 mt-2">
                  Se enviaron {resumen.patients - resumen.sent} menos que pacientes hay
                  (ayuno, cirugía o alta del día).
                </p>
              )}

              {yaFirmada ? (
                <div className="mt-4 bg-gray-50 border rounded-lg px-4 py-3 text-sm">
                  Ya firmada por <strong>{yaFirmada.received_by}</strong>
                  {yaFirmada.reason && <span className="text-gray-500"> · {yaFirmada.reason}</span>}
                </div>
              ) : (
                <>
                  {/* 🚨 No se pre-confirma la cantidad con un solo toque: un campo
                      prellenado se acepta sin contar y el dato de diferencias
                      —la causa raíz— nace inservible. */}
                  <div className="grid sm:grid-cols-2 gap-2 mt-4">
                    <button type="button" onClick={() => setModo('todas')}
                      className={`rounded-lg py-2.5 text-sm border-2 transition-colors
                        ${modo === 'todas' ? 'border-primary bg-primary/10 text-primary font-semibold' : 'border-gray-200'}`}>
                      Recibí las {resumen.sent}
                    </button>
                    <button type="button" onClick={() => setModo('diferencia')}
                      className={`rounded-lg py-2.5 text-sm border-2 transition-colors
                        ${modo === 'diferencia' ? 'border-amber-400 bg-amber-50 text-amber-800 font-semibold' : 'border-gray-200'}`}>
                      Hubo diferencia
                    </button>
                  </div>

                  {modo === 'diferencia' && (
                    <div className="grid sm:grid-cols-3 gap-3 mt-3">
                      <div>
                        <label className="text-xs text-gray-600 block mb-0.5">¿Cuántas llegaron?</label>
                        <input type="number" min="0" value={recibidas}
                          onChange={e => setRecibidas(e.target.value)}
                          className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-xs text-gray-600 block mb-0.5">Motivo</label>
                        <input value={motivo} onChange={e => setMotivo(e.target.value)}
                          className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
                      </div>
                    </div>
                  )}

                  {modo && (
                    <div className="mt-4 space-y-3">
                      <div>
                        <label className="text-xs text-gray-600 block mb-0.5">Nombre de quien recibe *</label>
                        <input value={nombre} onChange={e => setNombre(e.target.value)}
                          placeholder="Nombre completo"
                          className="w-full border rounded-lg px-2 py-1.5 text-sm"/>
                      </div>
                      {/* Observaciones de quien RECIBE, aparte del motivo:
                          ese explica la diferencia, esto es su voz. */}
                      <div>
                        <label className="text-xs text-gray-600 block mb-0.5">
                          Observaciones <span className="text-gray-400">(opcional)</span>
                        </label>
                        <textarea value={notas} onChange={e => setNotas(e.target.value)}
                          rows={2} maxLength={500}
                          className="w-full border rounded-lg px-2 py-1.5 text-sm resize-none"/>
                      </div>
                      <FirmaCanvas onChange={setFirma}/>
                      <button type="submit" disabled={saving}
                        className="w-full bg-primary text-white rounded-lg py-2.5 text-sm disabled:opacity-50">
                        {saving ? 'Registrando...' : 'Registrar recepción'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </form>

        <div className="bg-white rounded-xl shadow p-5 h-fit">
          {/* La fecha se dice explícita: el panel sigue al selector de la
              izquierda y sin verla parece que muestra siempre hoy. */}
          <div className="mb-3">
            <h2 className="font-semibold text-gray-800 text-sm">Entregas firmadas</h2>
            <p className="text-[11px] text-gray-400 capitalize">
              {new Date(`${date}T00:00:00`).toLocaleDateString('es-MX',
                { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}
            </p>
          </div>
          {/* Todos en UN documento, una página cada uno: el navegador bloquea
              la segunda ventana emergente, así que bajarlos de a uno era
              imposible en cuanto había más de una entrega. */}
          {dia.length > 1 && (
            <button onClick={todosLosComprobantes} disabled={bajando}
              className="w-full border rounded-lg py-2 text-xs text-gray-700 mb-3 hover:bg-gray-50 disabled:opacity-50">
              {bajando ? 'Preparando…' : `Comprobantes del día (${dia.length}) en PDF`}
            </button>
          )}
          {dia.length === 0 ? (
            <p className="text-xs text-gray-400">Sin entregas firmadas ese día.</p>
          ) : (
            <div className="space-y-2">
              {dia.map(e => (
                <button key={e.id} onClick={() => verFirma(e)}
                  className="w-full text-left border rounded-lg px-3 py-2 hover:bg-gray-50 transition-colors">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium text-gray-800">{e.department}</span>
                    <span className={`text-sm font-semibold ${e.received === e.sent ? 'text-green-700' : 'text-amber-700'}`}>
                      {e.received}/{e.sent}
                    </span>
                  </div>
                  <div className="text-[11px] text-gray-500">
                    {MEALS.find(([k]) => k === e.meal)?.[1] || e.meal} · {e.received_by}
                  </div>
                  {e.reason && <div className="text-[11px] text-amber-700 mt-0.5">{e.reason}</div>}
                  <div className="text-[11px] text-primary mt-0.5">Ver comprobante →</div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {comprobante && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
          onClick={() => setComprobante(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div>
                <h2 className="font-bold text-gray-800">Comprobante de entrega</h2>
                <p className="text-xs text-gray-500">
                  {comprobante.department} · {MEALS.find(([k]) => k === comprobante.meal)?.[1] || comprobante.meal}
                </p>
              </div>
              <button onClick={() => setComprobante(null)}
                className="w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:bg-gray-100">✕</button>
            </div>

            <div className="grid grid-cols-3 gap-2 mb-4">
              <Cifra label="Pacientes" valor={comprobante.patients ?? '—'}/>
              <Cifra label="Enviadas" valor={comprobante.sent}/>
              <Cifra label="Recibidas" valor={comprobante.received}
                tono={comprobante.received === comprobante.sent ? 'text-green-700' : 'text-amber-700'}/>
            </div>

            {comprobante.reason && (
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
                {comprobante.reason}
              </p>
            )}
            {comprobante.notes && (
              <p className="text-xs text-gray-700 bg-gray-50 border rounded-lg px-3 py-2 mb-3">
                <span className="text-gray-400">Observaciones: </span>{comprobante.notes}
              </p>
            )}

            <div className="border rounded-lg p-3 bg-gray-50">
              {comprobante.cargando ? (
                <p className="text-xs text-gray-400 text-center py-8">Cargando firma…</p>
              ) : comprobante.error ? (
                <p className="text-xs text-danger text-center py-8">{comprobante.error}</p>
              ) : (
                <img src={comprobante.signature} alt="Firma" className="w-full bg-white rounded"/>
              )}
              <p className="text-sm font-medium text-gray-800 mt-2 text-center">{comprobante.received_by}</p>
            </div>

            {/* Dos tiempos: el del dispositivo (puede venir de captura sin
                conexión) y el del servidor al subir. Ver CLAUDE.md. */}
            <div className="text-[11px] text-gray-500 mt-3 space-y-0.5">
              <div>Capturó: {comprobante.delivered_by_name || '—'}</div>
              {comprobante.signed_at && <div>Firmada: {new Date(comprobante.signed_at).toLocaleString('es-MX')}</div>}
              <div>Registrada: {new Date(comprobante.created_at).toLocaleString('es-MX')}</div>
            </div>

            {/* Sin librería de PDF: se manda a la impresión del navegador y el
                usuario elige "Guardar como PDF". Mismo camino que las etiquetas. */}
            <button
              onClick={() => imprimirComprobante(comprobante,
                { cliente: session?.client_name, firma: comprobante.signature })}
              disabled={comprobante.cargando || !!comprobante.error}
              className="w-full border rounded-lg py-2 text-sm text-gray-700 mt-4 hover:bg-gray-50 disabled:opacity-50">
              Imprimir / guardar como PDF
            </button>
            <p className="text-[11px] text-gray-400 mt-1 text-center">
              En el diálogo de impresión, elige <strong>Guardar como PDF</strong>.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
