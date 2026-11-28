import { useState, useEffect, useCallback } from 'react'
import api from '../../api'
import Toast from '../../components/Toast'
import {
  opcionesDeGrupo, grupoEfectivo, usaGrupos, cambiosPendientes, faltaHoraInicio, etiquetaDeGrupo,
  indiceDeGrupo,
} from '../../utils/gruposConsumo'

/* Un color por grupo para que se vea de un vistazo qué servicios están conectados:
   borde izquierdo, fondo tenue y una etiqueta con el nombre. Las clases van
   COMPLETAS (Tailwind no ve las que se arman con texto). Sin naranja: es el color
   de «cambio sin guardar». Más grupos que colores repiten color, no se rompen. */
const PALETA = [
  { borde: 'border-l-sky-400',     fondo: 'bg-sky-50/60',     etiqueta: 'bg-sky-100 text-sky-800' },
  { borde: 'border-l-violet-400',  fondo: 'bg-violet-50/60',  etiqueta: 'bg-violet-100 text-violet-800' },
  { borde: 'border-l-emerald-400', fondo: 'bg-emerald-50/60', etiqueta: 'bg-emerald-100 text-emerald-800' },
  { borde: 'border-l-rose-400',    fondo: 'bg-rose-50/60',    etiqueta: 'bg-rose-100 text-rose-800' },
  { borde: 'border-l-teal-400',    fondo: 'bg-teal-50/60',    etiqueta: 'bg-teal-100 text-teal-800' },
]

const mensaje = (e, porDefecto) => e.response?.data?.error || porDefecto

/* Servicios contratados de la unidad y su GRUPO de consumo. Vivía dentro del
   modal de *Editar Cliente*, junto a la identidad. Primera sección de la
   consolidación. Ver BACKLOG §6.10.

   🔑 Aquí YA NO se contrata un servicio (el alta con límites estaba en esta
   pantalla): asignar un servicio a una unidad se hace en Administración →
   Servicios («Asignar / Nuevo»), donde se ven sus horarios. Y tampoco se muestran
   los límites del contrato: `client_services.daily_limit/weekly_limit` no se
   aplican en el cobro (docs/BUGS.md B-06); los límites reales son por empleado.

   🚨 Mover la pantalla NO amplía quién la toca: los endpoints siguen siendo
   `adminOnly` y la pestaña solo se dibuja para el operador. Es lo mismo que ya hace
   `timezone_offset`, que vive aquí siendo exclusivo del operador. */
export default function ServiciosContratados({ clientId }) {
  const [contratados, setContratados] = useState(null)   // null = todavía no se sabe
  const [error, setError] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [corte, setCorte] = useState(null)               // null = todavía no se sabe
  /* BORRADOR de grupo y hora de inicio: nada se guarda al elegir, solo con el
     botón «Guardar cambios». Un cambio de grupo decide quién puede volver a
     comer; guardarlo al soltar el campo lo hacía sin que nadie lo decidiera. */
  const [borrador, setBorrador] = useState({})           // { [service_type_id]: grupo | '' }
  const [borradorCorte, setBorradorCorte] = useState(null)
  const [aviso, setAviso] = useState(null)
  const cerrarAviso = useCallback(() => setAviso(null), [])

  const cargar = () => api.get(`/clients/${clientId}`)
    .then(r => {
      setContratados(r.data.services || [])
      setCorte(r.data.operating_day_start ?? 0)
    })
    .catch(e => setError(mensaje(e, 'No se pudieron leer los servicios')))

  useEffect(() => {
    if (!clientId) return
    // Otra unidad: lo que estaba a medias era de la anterior
    setBorrador({}); setBorradorCorte(null)
    cargar()
  }, [clientId])

  const cambios = cambiosPendientes({ contratados: contratados || [], borrador, corte, borradorCorte })

  const elegirGrupo = (id, valor) => setBorrador(b => ({ ...b, [id]: valor }))
  const descartar = () => { setBorrador({}); setBorradorCorte(null) }

  /* 🚨 El POST de un servicio reescribe también los límites y `requires_access`,
     así que se mandan TAL CUAL están: omitirlos los reseteaba.
     Primero la hora de inicio y luego los grupos: con grupos y sin hora el día
     cuenta de 00:00 a 23:59 y la cena de la madrugada no se agrupa. Si algo falla
     se conserva en el borrador lo que no se guardó, para reintentar. */
  const guardar = async () => {
    if (!cambios.total || ocupado) return
    setOcupado(true); setError('')
    const fallos = []

    if (cambios.corte !== null) {
      try {
        await api.put(`/clients/${clientId}/settings`, { operating_day_start: cambios.corte })
        setBorradorCorte(null)
      } catch (e) { fallos.push(mensaje(e, 'No se pudo guardar la hora de inicio del día')) }
    }

    for (const c of cambios.grupos) {
      const s = contratados.find(x => x.service_type_id === c.service_type_id)
      try {
        await api.post(`/clients/${clientId}/services`, {
          service_type_id: s.service_type_id,
          daily_limit: s.daily_limit || 0,
          weekly_limit: s.weekly_limit || 0,
          requires_access: s.requires_access === 1 ? 1 : 0,
          consumption_group: c.grupo,
        })
        setBorrador(b => { const { [c.service_type_id]: _, ...resto } = b; return resto })
      } catch (e) { fallos.push(`${s.service_name}: ${mensaje(e, 'no se pudo guardar el grupo')}`) }
    }

    await cargar()
    setAviso(fallos.length
      ? { tipo: 'error', texto: `No se guardó todo. ${fallos.join(' · ')}` }
      : { tipo: 'ok', texto: 'Cambios guardados' })
    setOcupado(false)
  }

  /* 🚨 Quitar un servicio deja de cobrarlo: la gente que lo usa empieza a
     recibir "servicio no contratado" sin que nadie relacione una cosa con la
     otra. Por eso se confirma — en el modal se quitaba con un clic. */
  const quitar = async (id, nombre) => {
    if (!confirm(`¿Quitar "${nombre}"? La unidad dejará de poder cobrarlo.`)) return
    setOcupado(true); setError('')
    try {
      await api.delete(`/clients/${clientId}/services/${id}`)
      setContratados(s => s.filter(x => x.service_type_id !== id))
    } catch (e) { setError(mensaje(e, 'No se pudo quitar')) }
    finally { setOcupado(false) }
  }

  if (contratados === null && !error) return null

  const opciones = opcionesDeGrupo(contratados || [])
  const horaVisible = borradorCorte ?? corte ?? 0

  return (
    <div className="mt-8">
      <div className="mb-4">
        <h2 className="text-lg font-semibold text-gray-800">Servicios contratados</h2>
        <p className="text-sm text-gray-500 mt-0.5">
          Selecciona el mismo grupo para aquellos servicios que deban compartir un límite de consumo
          diario (por ejemplo, turnos nocturnos partidos por la medianoche).
        </p>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
        {error && <p className="text-sm text-danger mb-3">{error}</p>}

        {contratados?.length === 0 && (
          <p className="text-sm text-gray-400 py-4 text-center">
            Esta unidad no tiene ningún servicio contratado, así que no puede cobrar nada.
            Asígnalos en Administración → Servicios.
          </p>
        )}

        {contratados?.map(s => {
          const pendiente = s.service_type_id in borrador
            && grupoEfectivo(s, borrador) !== grupoEfectivo(s, {})
          const grupo = grupoEfectivo(s, borrador)        // incluye lo aún sin guardar
          const i = indiceDeGrupo(grupo, contratados)
          const color = i >= 0 ? PALETA[i % PALETA.length] : null
          return (
            <div key={s.service_type_id}
              className={`flex items-center gap-3 text-sm py-2 pl-3 border-b last:border-0 border-l-4
                ${color ? `${color.borde} ${color.fondo}` : 'border-l-transparent'}`}>
              <span className="flex-1 text-gray-800">
                {s.service_name}
                {color && (
                  <span className={`ml-2 px-2 py-0.5 rounded-full text-xs font-medium ${color.etiqueta}`}>
                    {etiquetaDeGrupo(grupo)}
                  </span>
                )}
              </span>
              <label className="flex items-center gap-1 text-xs text-gray-500">
                Grupo
                <select value={grupoEfectivo(s, borrador)} disabled={ocupado}
                  onChange={e => elegirGrupo(s.service_type_id, e.target.value)}
                  className={`border rounded px-2 py-1 text-xs w-36 text-gray-700 disabled:opacity-50
                    ${pendiente ? 'border-primary bg-orange-50' : ''}`}>
                  <option value="">— Sin grupo —</option>
                  {opciones.map(g => <option key={g} value={g}>{etiquetaDeGrupo(g)}</option>)}
                </select>
              </label>
              <button onClick={() => quitar(s.service_type_id, s.service_name)} disabled={ocupado}
                className="text-danger text-xs hover:underline disabled:opacity-40">
                Quitar
              </button>
            </div>
          )
        })}

        {/* Si la unidad usa algún grupo —también uno aún sin guardar— se ofrece la
            hora de inicio del día: así grupo y hora se guardan juntos. */}
        {corte !== null && usaGrupos(contratados || [], borrador) && (
          <div className="mt-4 pt-4 border-t text-sm">
            <label className="flex items-center gap-2 flex-wrap text-gray-700">
              <span className="font-medium">El día operativo empieza a las</span>
              <select value={horaVisible} disabled={ocupado}
                onChange={e => setBorradorCorte(Number(e.target.value))}
                className={`border rounded px-2 py-1 text-sm disabled:opacity-50
                  ${borradorCorte !== null && borradorCorte !== corte ? 'border-primary bg-orange-50' : ''}`}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>
                ))}
              </select>
            </label>
            <p className="text-xs text-gray-500 mt-1">
              Define a qué hora arranca oficialmente el día para los servicios agrupados. Los consumos
              registrados antes de esta hora se contabilizarán como parte del día anterior (ideal para
              cenas que cruzan la madrugada).
            </p>
            {faltaHoraInicio({ contratados: contratados || [], borrador, corte, borradorCorte }) && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1 mt-2">
                Con la hora en 00:00 el día cuenta de medianoche a medianoche: la cena de la
                madrugada no se agrupa con la de la noche anterior.
              </p>
            )}
          </div>
        )}

        {cambios.total > 0 && (
          <div className="mt-4 pt-4 border-t flex items-center gap-3 flex-wrap">
            <button onClick={guardar} disabled={ocupado}
              className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40">
              {ocupado ? 'Guardando...' : 'Guardar cambios'}
            </button>
            <button onClick={descartar} disabled={ocupado}
              className="text-sm text-gray-500 hover:underline disabled:opacity-40">
              Descartar
            </button>
            <span className="text-xs text-gray-500">
              {cambios.total} cambio{cambios.total !== 1 ? 's' : ''} sin guardar
            </span>
          </div>
        )}
      </div>

      <Toast aviso={aviso} onClose={cerrarAviso} />
    </div>
  )
}
