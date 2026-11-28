// ─────────────────────────────────────────────────────────────────────────
// ESCAPADO DE HTML para los documentos que se ARMAN COMO TEXTO: etiquetas,
// tickets y comprobantes. Se escriben con `document.write` en una ventana del
// MISMO origen que la app, así que un comentario como `<img onerror=...>`
// capturado por un capturista se ejecutaría en el navegador de Cocina o del
// ADC —donde vive su sesión—. React escapa solo; esto no, y no truena ni se ve.
// 🔑 Todo dato que venga de una persona o de un catálogo pasa por `esc` ANTES
// de ir dentro de una plantilla. Ver docs/BACKLOG.md → U17.
// ─────────────────────────────────────────────────────────────────────────

const SUSTITUTOS = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

// `null`/`undefined` salen como cadena vacía, no como "undefined" en el papel.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => SUSTITUTOS[c])
