import { useEffect, useState, useCallback } from 'react'
import api from '../api'
import { useAuth } from '../context/AuthContext'
import { porTipo, urlDeEmpresas, MSG_CLIENTES } from '../utils/clientes'
import { sigueAsignada, leerElegida, LLAVE_EMPRESA_ELEGIDA } from '../utils/empresaElegida'
import useEmpresaElegida from './useEmpresaElegida'

/* Unidades activas, para los selectores de empresa.
   · `tipo` acota a un tipo de unidad ('retail' | 'hospital' | 'comedor').
   · `habilitado` en false no pide nada. Casi siempre es `isSuperAdmin`: los
     demás roles operan su propia unidad y no eligen empresa.
   · 🚨 La lista que se OFRECE depende del rol (`urlDeEmpresas`): una cuenta de
     empresas asignadas recibe SOLO las suyas (`/clients/mine`); super_admin, todas.
   · Si la empresa que esa cuenta tenía elegida ya no está entre sus asignadas
     (asignación retirada, empresa dada de baja), se descarta y vuelve a la del token:
     el servidor la rechazaría con 403 en cada pantalla.
   El filtro por tipo vive en utils/clientes.js, con pruebas. */
export default function useClients({ tipo, habilitado = true } = {}) {
  const { session } = useAuth()
  const { activo, elegir } = useEmpresaElegida()
  const role = session?.role
  const [clients, setClients] = useState([])
  const [error, setError]     = useState('')

  const recargar = useCallback(() => {
    if (!habilitado) return Promise.resolve([])
    return api.get(urlDeEmpresas(role))
      .then(r => {
        const l = porTipo(r.data, tipo)
        setClients(l); setError('')
        /* Se valida contra la lista COMPLETA de asignadas, no contra la acotada por `tipo`:
           una empresa de otro tipo sigue siendo suya. */
        if (activo) {
          let crudo = null
          try { crudo = sessionStorage.getItem(LLAVE_EMPRESA_ELEGIDA) } catch { /* sin almacenamiento */ }
          const guardada = leerElegida(crudo, session?.id ?? session?.username)
          if (!sigueAsignada(guardada, r.data)) elegir(null)
        }
        return l
      })
      .catch(() => { setClients([]); setError(MSG_CLIENTES); return [] })
  }, [tipo, habilitado, role, activo, elegir, session?.id, session?.username])

  useEffect(() => { recargar() }, [recargar])

  return { clients, error, recargar }
}
