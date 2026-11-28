import { useAuth } from '../context/AuthContext'
import { puedeElegirEmpresa, esSoloLectura } from '../context/permissions'
import { clientIdInicial } from '../utils/empresaElegida'
import useEmpresaElegida from './useEmpresaElegida'

/* Lo que una pantalla necesita saber para ofrecer (o no) el selector de empresa.

   Separa tres cosas que las pantallas confundían bajo `role === 'super_admin'`:
   · `puedeElegir` — ¿hay selector? (super_admin entre todas; empresas asignadas, entre las suyas)
   · `esAdmin`     — ¿es administrador de verdad? (precios, asignar servicios, escribir…)
   · `esConsulta`  — ¿es una cuenta de empresas asignadas? (sin «Todas»; elige entre las suyas)

   `inicial` es el `client_id` con el que arranca el estado de la pantalla. Una cuenta de
   empresas asignadas elige con `cambiar(...)`: la elección se guarda, el layout REMONTA la
   pantalla (key por empresa) y vuelve a arrancar con la nueva — por eso no hace falta
   sincronizar estados a mano. super_admin sigue con el estado local de cada pantalla. */
export default function useEmpresaDePantalla() {
  const { session } = useAuth()
  const e = useEmpresaElegida()
  const esAdmin    = session?.role === 'super_admin'
  const esConsulta = e.activo
  const elegida    = esConsulta && e.id ? String(e.id) : null

  return {
    puedeElegir: puedeElegirEmpresa(session?.role),
    /* Rol de solo consulta: las pantallas ESCONDEN lo que escribe. El servidor ya lo rechaza (403 en el
       middleware `auth`); esto solo evita ofrecer botones que fallan. Nunca sustituye al servidor. */
    soloLectura: esSoloLectura(session?.role),
    esAdmin,
    esConsulta,
    elegida,                       // id (texto) de la empresa elegida, o null si no aplica
    nombre: e.nombre,              // nombre de la empresa vigente
    inicial: clientIdInicial({ esAdmin, elegida, deToken: session?.client_id }),
    /* Un cambio en el selector: la cuenta de empresas asignadas lo GUARDA (y la pantalla se
       remonta); super_admin ejecuta lo suyo (`local`). Con `null` (limpiar) solo aplica a admin. */
    cambiar: (c, local) => { if (esConsulta) { if (c) e.elegir(c) } else local?.(c) },
  }
}
