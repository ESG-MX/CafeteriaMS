import { useCallback, useMemo, useSyncExternalStore } from 'react'
import { useAuth } from '../context/AuthContext'
import { tieneEmpresasAsignadas } from '../context/permissions'
import {
  LLAVE_EMPRESA_ELEGIDA, leerElegida, textoDeElegida, empresaVigente,
} from '../utils/empresaElegida'

/* La empresa con la que trabaja AHORA una cuenta de empresas asignadas
   (super_consulta): la que eligió en una pantalla, o la del token si no eligió.
   La comparten las pantallas y el pie del menú, y vive en sessionStorage (por
   pestaña) — la lógica está en utils/empresaElegida.js, con pruebas.

   Para los demás roles no hace nada: devuelve la empresa del token, igual que antes.

   ⚠️ Elegir aquí NO cambia el token: es el cuerpo de las peticiones el que lleva
   `client_id`, y el servidor lo valida contra user_clients en cada una. */

// Almacén mínimo con suscripción: sessionStorage no avisa a la misma pestaña cuando
// algo lo cambia, así que quien escribe avisa.
const oyentes = new Set()
const avisar = () => oyentes.forEach(f => f())
const suscribir = (f) => { oyentes.add(f); return () => oyentes.delete(f) }

// Un texto (o null) es un valor estable para useSyncExternalStore: no hay que cachear objetos
const leerCrudo = () => {
  try { return sessionStorage.getItem(LLAVE_EMPRESA_ELEGIDA) } catch { return null }
}
const escribirCrudo = (texto) => {
  try {
    if (texto === null) sessionStorage.removeItem(LLAVE_EMPRESA_ELEGIDA)
    else sessionStorage.setItem(LLAVE_EMPRESA_ELEGIDA, texto)
  } catch { /* sin almacenamiento: la elección dura lo que la pantalla */ }
  avisar()
}

export default function useEmpresaElegida() {
  const { session } = useAuth()
  const activo  = tieneEmpresasAsignadas(session?.role)
  const crudo   = useSyncExternalStore(suscribir, leerCrudo, () => null)
  const usuario = session?.id ?? session?.username

  const guardada = useMemo(() => activo ? leerElegida(crudo, usuario) : null, [activo, crudo, usuario])
  const vigente  = empresaVigente({ guardada, deToken: { id: session?.client_id, name: session?.client_name } })

  // `empresa` null = volver a la del token
  const elegir = useCallback((empresa) => escribirCrudo(textoDeElegida(usuario, empresa)), [usuario])

  return {
    activo,                       // ¿esta cuenta elige empresa?
    id: vigente.id,               // número | null
    nombre: vigente.name,
    elegida: Boolean(guardada),   // ¿hay una elección que no es la del token?
    elegir,
  }
}
