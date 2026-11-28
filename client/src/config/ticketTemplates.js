// ─────────────────────────────────────────────────────────────────────────
// CATÁLOGO de plantillas de ticket de comanda (para la UI de Clientes).
// Los BUILDERS (que arman el HTML) viven en client/src/utils/printer.js.
// Aquí solo está el catálogo para el <select> y el valor guardado en
// clients.ticket_template.
//
// 'auto' = deja que el sistema derive el formato del contenido de la comanda
//   (si hay paciente → detallado; si no → piso). Es el default y reproduce el
//   comportamiento actual sin configurar nada.
//
// ➕ Formato nuevo: agrega su builder en printer.js (TICKET_BUILDERS) y su
//    entrada aquí con el mismo key.
export const TICKET_TEMPLATES = {
  auto:    { label: 'Automático (según la comanda)' },
  bed:     { label: 'Piso (número grande)' },
  patient: { label: 'Paciente (detallado)' },
}

export const TICKET_TEMPLATE_KEYS = Object.keys(TICKET_TEMPLATES)
