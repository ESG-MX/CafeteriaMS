// Dispatcher del tablero: uno por MÓDULO de la unidad. Una unidad de un solo
// módulo ve el suyo, como siempre; una dual (comedor + hospital) ve pestañas.
// Cada variante vive en pages/dashboards/ — antes eran 723 líneas en un archivo.
// Qué tableros ofrece cada sesión lo decide context/tableros.js (puro y probado).
import { useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { M } from '../context/modulos'
import { tablerosDe } from '../context/tableros'
import { INSIGNIAS } from '../utils/tipoUnidad'
import Pestanas from '../components/Pestanas'
import RetailDashboard from './dashboards/Retail'
import ComedorDashboard from './dashboards/Comedor'
import HospitalDashboard from './dashboards/Hospital'

const VISTAS = {
  [M.COMEDOR]:  ComedorDashboard,
  [M.HOSPITAL]: HospitalDashboard,
  [M.RETAIL]:   RetailDashboard,
}

export default function Dashboard() {
  const { session } = useAuth()
  const tableros = tablerosDe(session)
  const [elegido, setElegido] = useState(null)

  // Sin módulo conocido se cae en el de comedor, como hacía el dispatcher por tipo.
  if (tableros.length === 0) return <ComedorDashboard />

  const activo = tableros.includes(elegido) ? elegido : tableros[0]
  const Vista = VISTAS[activo] || ComedorDashboard
  if (tableros.length === 1) return <Vista />

  /* Solo se monta el tablero ACTIVO: cada uno abre su WebSocket y su sondeo de
     5 min, y con los dos montados se duplicaría todo en segundo plano. */
  /* Altura = viewport − barra superior (3.5rem) − relleno de <main> (3rem): las pestañas quedan fijas y el
     scroll lo tiene el contenido del tablero, no la página. Solo con pestañas (unidad con varios módulos);
     un tablero único se queda como siempre. Si cambian esas medidas en AppLayout, se ajusta aquí. */
  return (
    <div className="flex flex-col h-[calc(100vh-6.5rem)] min-h-[24rem]">
      <div className="shrink-0">
        <Pestanas
          opciones={tableros.map(m => ({ id: m, label: `${INSIGNIAS[m].icono} ${INSIGNIAS[m].etiqueta}` }))}
          activa={activo}
          onCambio={setElegido}
        />
      </div>
      <div className="flex-1 min-h-0 overflow-auto">
        <Vista />
      </div>
    </div>
  )
}
