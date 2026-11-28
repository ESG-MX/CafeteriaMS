import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react'
import api from '../api'
import SearchSelect from './SearchSelect'
import SelectorServicio from './SelectorServicio'
import FirmaVale from './FirmaVale'
import ValesDelDia from './ValesDelDia'
import { rotuloPiso } from '../utils/formato'
import {
  MAX_PISO, MAX_COMENTARIO, MAX_CANTIDAD, limpiarPiso, quitarLinea, cambiarComentario, calcularAlto, puedeAgregar,
} from '../utils/capturaPiso'
import {
  COMIDAS, MAX_LINEAS_VALE, MAX_AUTORIZA, etiquetaComida, cantidadComida, hoyLocal,
  agregarLineasVale, agregarForanea, totalForaneos, validarVale,
  armarPayloadPacientes, armarPayloadForaneos,
} from '../utils/vales'

/* Vale de los hospitales de formato SIMPLE (Demo Simple). Una sola pantalla para las dos
   pestañas, porque comparten cabecera (autoriza, fecha, servicio), firma y panel del día:
     · tipo 'paciente' → líneas (servicio, piso, dieta, comentario); cada una es una charola.
     · tipo 'foraneo'  → cuántos desayunos, comidas y cenas; sin personas ni piso.
   «Registrar vale» valida y abre la FIRMA; al confirmar se manda a /vales/pacientes o
   /vales/foraneos. Toda la lógica vive en utils/vales.js (probada); aquí solo se pinta.
   Ver CLAUDE.md → Vales con folio y firma. */
const inputCls = 'w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary'
const labelCls = 'block text-xs font-semibold text-gray-500 uppercase mb-1.5'
// Enter dentro de un campo NO envía el formulario: hace lo que el campo promete, o nada.
const alEnter = (fn) => (e) => { if (e.key === 'Enter') { e.preventDefault(); fn?.() } }

export default function ValeSimple({ tipo, clientId }) {
  const foraneo = tipo === 'foraneo'
  const [autoriza, setAutoriza] = useState('')
  const [fecha, setFecha] = useState(hoyLocal())
  const [meal, setMeal] = useState('comida')
  const [piso, setPiso] = useState('')
  const [dietas, setDietas] = useState([])
  const [dietaId, setDietaId] = useState('')
  const [cantidad, setCantidad] = useState('1')
  const [lines, setLines] = useState([])
  const [nota, setNota] = useState('')
  const [errAgregar, setErrAgregar] = useState('')
  const [msg, setMsg] = useState(null)
  const [firmando, setFirmando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [errFirma, setErrFirma] = useState('')
  const [vales, setVales] = useState([])
  const [cargando, setCargando] = useState(true)
  const peticion = useRef(0)

  /* Igual que Comandas con captura por piso: de `lg` para arriba la rejilla ocupa TODO el alto
     que queda y lo que sobra se desplaza dentro de cada tarjeta, no en la página. Se MIDE al
     montar y al cambiar el tamaño de la ventana. En pantallas chicas todo fluye. */
  const rejillaRef = useRef(null)
  const [altoRejilla, setAltoRejilla] = useState(null)
  useLayoutEffect(() => {
    const medir = () => {
      const el = rejillaRef.current
      if (!el || window.innerWidth < 1024) return setAltoRejilla(null)
      setAltoRejilla(calcularAlto(window.innerHeight, el.getBoundingClientRect().top + window.scrollY))
    }
    medir()
    window.addEventListener('resize', medir)
    return () => window.removeEventListener('resize', medir)
  }, [])

  const cargarDia = useCallback(() => {
    if (!clientId) return Promise.resolve()
    const n = ++peticion.current
    return api.get('/vales', { params: { client_id: clientId, date: fecha, kind: tipo } })
      .then(r => { if (n === peticion.current) setVales(r.data) })
      .catch(() => { if (n === peticion.current) setVales([]) })
      .finally(() => { if (n === peticion.current) setCargando(false) })
  }, [clientId, fecha, tipo])

  useEffect(() => { setCargando(true); cargarDia() }, [cargarDia])
  useEffect(() => {
    if (foraneo || !clientId) return
    api.get('/diets', { params: { client_id: clientId, fallback: 1 } })
      .then(r => setDietas(r.data)).catch(() => setDietas([]))
  }, [clientId, foraneo])

  // «Agregar» espera lo mínimo: quién autoriza y, en pacientes, también piso y dieta.
  const listoParaAgregar = autoriza.trim() !== '' && (foraneo || puedeAgregar(piso, dietaId))

  const agregar = () => {
    if (!listoParaAgregar) return
    const r = foraneo
      ? agregarForanea(lines, meal, cantidad)
      : agregarLineasVale(lines, { meal, floor: piso, dieta: dietas.find(d => String(d.id) === String(dietaId)), cantidad })
    if (r.error) return setErrAgregar(r.error)
    setErrAgregar(''); setLines(r.lines); setMsg(null)
    setCantidad('1')
    if (!foraneo) setDietaId('')
  }

  const datos = { authorized_by: autoriza, service_date: fecha, lines, comments: nota }
  const revisar = () => {
    setMsg(null)
    const m = validarVale(tipo, datos)
    if (m) return setMsg({ ok: false, text: m })
    setErrFirma(''); setFirmando(true)
  }

  const confirmar = async (firma) => {
    setGuardando(true); setErrFirma('')
    try {
      const extra = { client_id: clientId }
      const { data } = await api.post(foraneo ? '/vales/foraneos' : '/vales/pacientes',
        foraneo ? armarPayloadForaneos(datos, firma, extra) : armarPayloadPacientes(datos, firma, extra))
      setFirmando(false)
      setMsg({ ok: true, text: `Vale ${data.folio ?? data.vale?.folio ?? ''} registrado` })
      setLines([]); setNota(''); setAutoriza('')   // meal y fecha se conservan: suelen llegar varios
      cargarDia()
    } catch (e) {
      const texto = e.response?.data?.error
      if (e.response && e.response.status < 500) return setErrFirma(texto || 'No se pudo registrar el vale')
      // Sin respuesta o error del servidor: pudo haberse guardado. No se reintenta a ciegas.
      setFirmando(false)
      cargarDia()
      setMsg({ ok: false, text: `${texto || 'No se obtuvo respuesta'}. Revisa «Vales del día» antes de volver a registrarlo.` })
    } finally { setGuardando(false) }
  }

  const resumen = foraneo
    ? lines.map(l => cantidadComida(l.meal, l.qty))
    : [`${lines.length} charola${lines.length === 1 ? '' : 's'} · ${new Set(lines.map(l => l.meal)).size} servicio(s)`]
  const total = foraneo ? totalForaneos(lines) : lines.length

  return (
    <div ref={rejillaRef} style={altoRejilla ? { height: altoRejilla } : undefined}
      className="grid gap-5 lg:grid-cols-3">
      {/* la fila de la lista (pacientes: la 5.ª; foráneos: la 4.ª) es la que se estira */}
      <form onSubmit={e => e.preventDefault()}
        className={`bg-white rounded-xl shadow p-5 h-fit lg:h-full lg:min-h-0 lg:col-span-2 grid sm:grid-cols-2 gap-4 ${
          foraneo
            ? 'lg:grid-rows-[auto_auto_auto_minmax(0,1fr)_auto_auto_auto]'
            : 'lg:grid-rows-[auto_auto_auto_auto_minmax(0,1fr)_auto_auto]'}`}>
        <div>
          <label className={labelCls}>Autorizado por *</label>
          <input value={autoriza} maxLength={MAX_AUTORIZA} onChange={e => setAutoriza(e.target.value)}
            onKeyDown={alEnter()} placeholder="Nombre de quien autoriza el vale" className={inputCls}/>
        </div>
        <div>
          <label className={labelCls}>Fecha</label>
          <input type="date" value={fecha} min={hoyLocal()}
            onChange={e => setFecha(e.target.value || hoyLocal())} className={inputCls}/>
        </div>

        <div className="sm:col-span-2">
          <label className={labelCls}>Servicio *</label>
          <SelectorServicio value={meal} onChange={setMeal} opciones={COMIDAS}/>
        </div>

        {!foraneo && (
          <div className="sm:col-span-2 flex items-center gap-3">
            <label className={`${labelCls} !mb-0 w-14 shrink-0`}>Piso *</label>
            <input value={piso} maxLength={MAX_PISO} onChange={e => setPiso(limpiarPiso(e.target.value))}
              onKeyDown={alEnter()} placeholder="Ej. 5, PB, Cuarto Piso - Traumatología" className={inputCls}/>
          </div>
        )}

        {/* Dieta, cantidad y «Agregar» en UNA línea, con las etiquetas al lado: cada fila que se
            ahorra aquí la gana la lista de dietas. */}
        <div className="sm:col-span-2">
          <div className="flex flex-wrap items-center gap-3">
            {!foraneo && (<>
              <label className={`${labelCls} !mb-0 w-14 shrink-0`}>Dieta *</label>
              <div className="flex-1 min-w-[10rem]">
                <SearchSelect options={dietas} value={dietaId}
                  onChange={d => { setDietaId(d ? String(d.id) : ''); setErrAgregar('') }}
                  placeholder="— Selecciona dieta —"/>
              </div>
            </>)}
            <label className={`${labelCls} !mb-0 shrink-0`}>Cantidad *</label>
            <input type="number" min={1} max={foraneo ? undefined : MAX_CANTIDAD} inputMode="numeric" value={cantidad}
              onChange={e => { setCantidad(e.target.value); setErrAgregar('') }} onKeyDown={alEnter(agregar)}
              className={`${inputCls} !w-24 shrink-0`}/>
            <button type="button" onClick={agregar} disabled={!listoParaAgregar}
              title={listoParaAgregar ? '' : (foraneo ? 'Captura quién autoriza el vale' : 'Captura quién autoriza, el piso y la dieta')}
              className="bg-primary hover:bg-primary-500 text-white font-semibold px-6 py-2.5 rounded-lg text-sm transition-colors shrink-0 disabled:opacity-40 disabled:hover:bg-primary">
              Agregar
            </button>
          </div>
          {errAgregar && <p className="text-xs text-red-600 mt-1.5">❌ {errAgregar}</p>}
        </div>

        <div className="sm:col-span-2 rounded-xl border border-gray-200 bg-gray-50/60 p-3 flex flex-col min-h-0">
          <div className="flex items-baseline justify-between mb-2 px-1">
            <h3 className="text-sm font-semibold text-gray-500 uppercase">{foraneo ? 'Servicios del vale' : 'Dietas del vale'}</h3>
            <span className="text-xs text-gray-400">{foraneo ? `${total} en total` : `${lines.length} de ${MAX_LINEAS_VALE}`}</span>
          </div>
          {lines.length === 0 ? (
            <p className="flex-1 flex items-center justify-center text-center text-sm text-gray-400 py-6">
              {foraneo ? 'Agrega cuántos desayunos, comidas o cenas.' : 'Agrega las dietas. Cada una será una charola con su propio comentario.'}
            </p>
          ) : (
            <div className="flex-1 min-h-0 max-h-96 lg:max-h-none overflow-auto space-y-2 pr-1">
              {lines.map(l => foraneo ? (
                <div key={l.id} className="bg-white border border-gray-100 rounded-lg px-3 py-2 flex items-center justify-between">
                  <span className="text-base font-bold text-navy-900">{etiquetaComida(l.meal)} <span className="text-gray-500 font-semibold">× {l.qty}</span></span>
                  <button type="button" onClick={() => setLines(ls => ls.filter(x => x.id !== l.id))}
                    className="text-sm font-medium text-red-500 hover:text-red-700 px-1">Quitar</button>
                </div>
              ) : (
                <div key={l.id} className="bg-white border border-gray-100 rounded-lg px-3 py-2 grid gap-x-3 gap-y-1
                  grid-cols-[minmax(0,11rem)_minmax(0,1fr)_auto] items-center">
                  <div className="min-w-0">
                    <div className="text-xs text-gray-400 truncate">{etiquetaComida(l.meal)} · {rotuloPiso(l.floor)}</div>
                    <div className="text-base font-bold text-navy-900 leading-tight">{l.diet_name}</div>
                  </div>
                  <input value={l.comments} maxLength={MAX_COMENTARIO} onKeyDown={alEnter()}
                    onChange={e => setLines(ls => cambiarComentario(ls, l.id, e.target.value))}
                    placeholder="Comentario (opcional)"
                    className="w-full border rounded-lg px-2.5 py-2 text-base focus:outline-none focus:ring-2 focus:ring-primary"/>
                  <button type="button" onClick={() => setLines(ls => quitarLinea(ls, l.id))}
                    className="text-sm font-medium text-red-500 hover:text-red-700 px-1">Quitar</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {foraneo && (
          <div className="sm:col-span-2 flex items-center gap-3">
            <label className={`${labelCls} !mb-0 shrink-0`}>Nota (opcional)</label>
            <textarea value={nota} rows={1} maxLength={MAX_COMENTARIO} onChange={e => setNota(e.target.value)}
              placeholder="Ej. personal de otra unidad en capacitación" className={`${inputCls} resize-none`}/>
          </div>
        )}

        <button type="button" onClick={revisar} disabled={guardando || lines.length === 0}
          title={lines.length === 0 ? 'Agrega al menos una dieta' : ''}
          className="sm:col-span-2 bg-primary hover:bg-primary-500 text-white font-semibold py-2.5 rounded-lg text-sm disabled:opacity-40">
          Registrar vale
        </button>
        <p className="sm:col-span-2 text-[11px] text-center text-amber-700 -mt-2">
          {foraneo
            ? <>Solo se captura con el <strong>vale firmado</strong> en mano: cuántos desayunos, comidas y cenas para personal foráneo.</>
            : <>Solo se captura con el <strong>vale firmado y autorizado</strong> en mano. Un vale puede llevar varios servicios y pisos.</>}
        </p>
        {msg && (
          <p className={`sm:col-span-2 text-sm text-center ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>
            {msg.ok ? '✅ ' : '❌ '}{msg.text}
          </p>
        )}
      </form>

      <ValesDelDia tipo={tipo} vales={vales} cargando={cargando}/>

      {firmando && (
        <FirmaVale
          titulo={foraneo ? 'Vale de foráneos' : 'Vale de pacientes'}
          autoriza={autoriza.trim()} resumen={[`Para el ${fecha}`, ...resumen]}
          guardando={guardando} error={errFirma}
          onConfirmar={confirmar} onCancelar={() => setFirmando(false)}/>
      )}
    </div>
  )
}
