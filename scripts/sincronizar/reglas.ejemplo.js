// Copia este archivo como reglas.local.js (git lo ignora) y pon ahí los nombres reales.
// REEMPLAZOS se aplica en orden a rutas y contenido: [texto o RegExp con g, reemplazo o función].
// PROHIBIDOS son RegExp SIN g: si una línea del resultado coincide, la sincronización falla.
// EXCLUIR (opcional) son rutas del repo base que no se traen y cuyo nombre no debe quedar en git.
const REEMPLAZOS = [
  ['Empresa Real S.A.', 'CafeteriaMS'],
  ['cliente_real_admin', 'super_admin'],
  [/\bCLIENTE REAL\b/g, 'Demo Company A'],
];

const PROHIBIDOS = [
  /empresa real/i,
  /cliente real/i,
];

const EXCLUIR = [
  'client/public/logo-del-cliente-real.png',
];

module.exports = { REEMPLAZOS, PROHIBIDOS, EXCLUIR };
