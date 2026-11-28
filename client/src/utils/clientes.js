// ─────────────────────────────────────────────────────────────────────────
// LISTA DE UNIDADES — la parte pura (sin React y sin axios).
//
// 🚨 `GET /clients` YA filtra `active=1` en el servidor. El `.filter(c => c.active)`
// estaba escrito en SEIS pantallas y no quitaba nunca nada. Lo que sostiene esa
// afirmación no es la costumbre: `server/routes/clients.test.js` falla si ese
// WHERE desaparece del endpoint.
// ─────────────────────────────────────────────────────────────────────────

import { modulosDe } from '../context/modulos'
import { tieneEmpresasAsignadas } from '../context/permissions'

export const MSG_CLIENTES = 'No se pudo cargar la lista de empresas.'

/* De dónde sale la lista que se OFRECE en un selector de empresa.
   · Una cuenta de empresas asignadas: SOLO las suyas (`/clients/mine`).
   · Los demás (super_admin): todas las activas (`/clients`).
   🚨 Esto decide el universo que se ofrece, no lo que se puede ver: eso lo valida el
   servidor en cada petición (user_clients). Pedir `/clients` y filtrar en pantalla
   sería esconder, no proteger. */
export const urlDeEmpresas = (role) => tieneEmpresasAsignadas(role) ? '/clients/mine' : '/clients'

/* Acota la lista a un tipo de unidad. Sin tipo, vienen todas.
   `clients.type` es NOT NULL DEFAULT 'comedor'; el fallback cubre una fila
   anterior a la columna, que se lee como comedor igual que en el servidor.
   🚨 `type` es un CONJUNTO ('comedor,hospital'): una unidad dual entra al filtrar
   por comedor Y al filtrar por hospital. Con igualdad exacta desaparecía de los
   dos selectores. */
export const porTipo = (clients, tipo) => {
  const lista = Array.isArray(clients) ? clients : []
  if (!tipo) return lista
  return lista.filter(c => modulosDe(c?.type || 'comedor').includes(tipo))
}
