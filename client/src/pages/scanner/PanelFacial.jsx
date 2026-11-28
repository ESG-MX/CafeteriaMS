import { LECTOR, MENSAJE_LECTOR, respaldoTecleado } from '../../utils/puenteLector'
import { pedidoAlComensal } from '../../utils/eventosLector'

/* Panel del método por TERMINAL EXTERNA (hoy el Hikvision por rostro).
   La identidad la resuelve el aparato; aquí solo se informa en qué estado está
   la cadena kiosco → puente → lector, y el cobro corre solo en `usePuenteLector`.

   🚨 Los cuatro fallos se muestran DISTINTOS a propósito: cada uno se arregla
   en un lugar diferente, y un mensaje único manda a revisar la máquina
   equivocada. Los textos viven en `utils/puenteLector.js`, con pruebas.
   Ver COBRO-FACIAL.md → Estados de pantalla. */

/* Qué hacer con cada fallo. El mensaje dice QUÉ pasa; esto dice QUÉ HACER —
   sin eso, quien está enfrente sabe que algo falla y no a quién llamar. */
const QUE_HACER = {
  [LECTOR.sinConfig]:  'Un administrador debe darlo de alta en Configuración.',
  [LECTOR.sinDatos]:   'Revisa la conexión con la central, no el lector: el aparato puede estar bien.',
  [LECTOR.sinPuente]:  'Abre el puente del lector en esta computadora y vuelve a intentar.',
  [LECTOR.credencial]: 'Hay que actualizar la contraseña del lector en Configuración.',
  [LECTOR.sinLector]:  'Revisa que el lector esté encendido y conectado a la red.',
}

const TONO = {
  [LECTOR.listo]:      { caja: 'bg-emerald-50 ring-2 ring-emerald-300', texto: 'text-emerald-700' },
  [LECTOR.sinPuente]:  { caja: 'bg-red-50 ring-2 ring-red-300',         texto: 'text-red-700' },
  [LECTOR.credencial]: { caja: 'bg-red-50 ring-2 ring-red-300',         texto: 'text-red-700' },
  [LECTOR.sinConfig]:  { caja: 'bg-amber-50 ring-2 ring-amber-300',     texto: 'text-amber-700' },
  [LECTOR.sinDatos]:   { caja: 'bg-amber-50 ring-2 ring-amber-300',     texto: 'text-amber-700' },
  [LECTOR.sinLector]:  { caja: 'bg-amber-50 ring-2 ring-amber-300',     texto: 'text-amber-700' },
}

export default function PanelFacial({
  lector, onCobrarNumero, identifier, setIdentifier, loading, inputRef, sinRespaldo,
}) {
  /* La regla de cuándo se ofrece el respaldo vive en `utils/puenteLector.js`. */
  /* ⚠️ `null` = todavía no se sabe. No se pinta ningún fallo hasta que el hook
     haya preguntado: anunciar "el puente no responde" mientras se comprueba
     manda a revisar una máquina que puede estar perfecta. */
  const estado = lector?.estado ?? null
  const comprobando = estado === null
  const listo = estado === LECTOR.listo
  const modoRespaldo = respaldoTecleado({ estado, hayRespaldo: !sinRespaldo })
  const tono = comprobando
    ? { caja: 'bg-gray-100 ring-2 ring-gray-200', texto: 'text-gray-500' }
    : (TONO[estado] || TONO[LECTOR.sinConfig])

  return (
    <div className="bg-white rounded-xl shadow p-6 flex flex-col items-center gap-3 text-center">
      <div className={`w-24 h-24 rounded-full flex items-center justify-center text-5xl ${tono.caja}`}>
        {comprobando ? '⏳' : listo ? '👤' : '⚠️'}
      </div>

      <p className={`text-sm font-medium ${tono.texto}`}>
        {comprobando
          ? 'Comprobando el lector...'
          : (lector?.mensaje
              || (listo && lector?.minors != null
                    ? pedidoAlComensal(lector.minors)
                    : MENSAJE_LECTOR[estado]))}
      </p>

      {!listo && !comprobando && <p className="text-sm text-gray-500">{QUE_HACER[estado]}</p>}

      {/* 🚨 Cuando no hay a dónde caer hay que decirlo: si no, la pantalla
          culpa al aparato y nadie se entera de que además falta habilitar el
          número de empleado como respaldo en Configuración. */}
      {!listo && !comprobando && sinRespaldo && (
        <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          Esta unidad no tiene otro método de cobro habilitado, así que no se puede
          cobrar mientras el lector no responda.
        </p>
      )}

      {/* ── EL RESPALDO, EN ESTA MISMA PÁGINA ────────────────────────────
          🚨 No es otra pestaña. Con la terminal externa nadie mira el kiosco,
          así que mandar a cambiar de pestaña —o cambiarla solo— deja la
          terminal en un sitio del que no vuelve cuando el lector se recupera.
          Teclear es EXCEPCIONAL: se abre solo cuando el lector no registra, y
          con el lector sano queda como enlace para el caso raro.
          Ver COBRO-FACIAL.md → El respaldo tecleado vive en la MISMA página. */}
      {modoRespaldo === 'abierto' && (
        <form onSubmit={onCobrarNumero} className="w-full mt-2 border-t pt-4 flex flex-col gap-2">
          <label htmlFor="respaldo-numero" className="text-xs font-medium text-gray-500 uppercase tracking-wide">
            {listo ? 'Cobrar por número de empleado' : 'Mientras tanto, cobra por número de empleado'}
          </label>
          <div className="flex gap-2">
            <input
              id="respaldo-numero"
              ref={inputRef}
              value={identifier}
              onChange={e => setIdentifier(e.target.value)}
              placeholder="Número de empleado"
              inputMode="numeric"
              className="flex-1 border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary"
              autoComplete="off"
              disabled={loading}
            />
            <button type="submit" disabled={loading || !identifier.trim()}
              className="bg-primary text-white px-4 py-2 rounded-lg text-sm font-medium disabled:opacity-40">
              {loading ? '...' : 'Cobrar'}
            </button>
          </div>
          {listo && (
            <p className="text-xs text-gray-400 text-left">
              En caso de que el lector no reconoce.
            </p>
          )}
        </form>
      )}
    </div>
  )
}
