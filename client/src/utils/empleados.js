// ─────────────────────────────────────────────────────────────────────────
// EMPLEADOS — lógica pura de la lista.
//
// 🚨 El número de empleado se reusa como número de TARJETA: cuando alguien se
// va, el siguiente titular hereda el número y quedan DOS filas con el mismo.
// Nutrición lo reportó como duplicado y pidió borrar el inactivo — que es
// justo la fila que sostiene sus consumos ya facturados.
// Marcarlo lo convierte de "duplicado" en "historial", que es lo que es.
// ─────────────────────────────────────────────────────────────────────────

import { tiene, M } from '../context/modulos'

const num = (e) => String(e?.employee_number ?? '').trim()

/* ¿Esta unidad es DUAL (comedor + hospital)? Es la regla para mostrar el campo «ID Biométrico»
   en el modal de empleado: solo las duales lo capturan. Recibe `clients.type` crudo; sin tipo
   (la unidad aún no se elige o no se sabe) NO se muestra — un default mostraría un campo a quien
   no le toca. */
export const esUnidadDual = (tipo) => !!tipo && tiene(tipo, M.COMEDOR) && tiene(tipo, M.HOSPITAL)

/* ¿Tiene encendido el método `external_device` (terminal externa)? Recibe la lista de
   `GET /clients/:id/scan-methods` ([{ key, enabled }]); sin lista (aún no cargó) → false. */
export const tieneTerminalExterna = (metodos) =>
  Array.isArray(metodos) && metodos.some(m => m?.key === 'external_device' && !!m.enabled)

/* ¿Se ofrece el campo «ID Biométrico»? Unidades DUALES (siempre) o con COMEDOR y terminal
   externa encendida (Demo Company D, Demo Company B…). Sin tipo o sin saber los métodos NO se muestra. */
export const ofreceIdLector = (tipo, metodos) =>
  esUnidadDual(tipo) || (!!tipo && tiene(tipo, M.COMEDOR) && tieneTerminalExterna(metodos))

/* Números que tienen una fila ACTIVA y otra INACTIVA: la tarjeta cambió de
   titular. Devuelve un Set para consultarlo por fila sin recorrer la lista. */
export const tarjetasReasignadas = (empleados) => {
  const lista = Array.isArray(empleados) ? empleados : []
  const activos = new Set()
  for (const e of lista) { const n = num(e); if (e?.active && n) activos.add(n) }

  const reasignadas = new Set()
  for (const e of lista) {
    const n = num(e)
    if (!e?.active && n && activos.has(n)) reasignadas.add(n)
  }
  return reasignadas
}
