import { useAuth } from '../context/AuthContext'
import { etiquetaDeTipo } from '../utils/tipoUnidad'

// ─────────────────────────────────────────────────────────────────────────
// Pantalla para una sesión válida SIN ninguna pantalla visible.
//
// Pasa cuando el rol no aplica al tipo de unidad: p. ej. un usuario `scanner`
// en una unidad retail (canSee le bloquea Scanner por ser retail y Cocina por
// no ser hospital → cero features).
//
// Antes esto no existía: App.jsx caía a '/scanner', cuyo guard redirigía otra
// vez a '/scanner'. La pantalla se quedaba en blanco sin explicación y el
// operador no podía distinguirlo de un sistema caído. Aquí al menos se dice
// qué pasa, con los datos que necesita quien va a corregirlo.
// ─────────────────────────────────────────────────────────────────────────

const ROL_LABEL = {
  super_admin:   'Super Admin',
  super_consulta: 'Super Consulta',
  admin_empresa: 'Administrador de empresa',
  scanner:       'Scanner',
  cocina:        'Cocina',
  comandas:      'Comandas',
  adc:           'ADC',
}


export default function SinAcceso() {
  const { session, logout } = useAuth()

  return (
    <div className="flex items-center justify-center min-h-[70vh] px-4">
      <div className="max-w-md w-full bg-white rounded-xl border border-gray-200 p-8 text-center">
        <div className="w-14 h-14 rounded-full bg-primary/10 text-primary mx-auto mb-5
                        flex items-center justify-center text-2xl">
          🔒
        </div>

        <h1 className="text-lg font-semibold text-navy-900 mb-2">
          Tu usuario no tiene pantallas asignadas
        </h1>

        <p className="text-sm text-gray-500 mb-6">
          La sesión se inició correctamente, pero tu rol no corresponde al tipo de
          unidad en la que está dada de alta tu cuenta. Un administrador debe
          ajustarlo.
        </p>

        <dl className="text-sm text-left bg-gray-50 rounded-lg divide-y divide-gray-200 mb-6">
          {[
            ['Usuario', session?.username],
            ['Rol',     ROL_LABEL[session?.role] || session?.role],
            ['Unidad',  session?.client_name],
            ['Tipo',    session?.client_type ? etiquetaDeTipo(session.client_type) : '—'],          ].map(([k, v]) => (
            <div key={k} className="flex justify-between px-4 py-2.5">
              <dt className="text-gray-500">{k}</dt>
              <dd className="font-medium text-gray-700">{v || '—'}</dd>
            </div>
          ))}
        </dl>

        <p className="text-xs text-gray-400 mb-5">
          Comparte estos datos con el administrador del sistema para agilizar la
          corrección.
        </p>

        <button
          onClick={logout}
          className="w-full py-2.5 rounded-lg bg-navy-900 text-white text-sm font-medium
                     hover:bg-navy-800 transition-colors"
        >
          Cerrar sesión
        </button>
      </div>
    </div>
  )
}
