// Tasa de IVA — definición única (catálogo de productos + registro de ventas).
// Ver CLAUDE.md → Retail.

const TAX_RATES   = [0, 8, 16]
const DEFAULT_TAX = 16

// ⚠️ Vacío NO es tasa cero. Se exige número o texto con contenido: Number()
// convierte null, '', [] y [0] en 0, y colarían como exento.
function taxOf(v) {
  const usable = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')
  if (!usable) return DEFAULT_TAX
  const n = Number(v)
  return TAX_RATES.includes(n) ? n : DEFAULT_TAX
}

module.exports = { taxOf, TAX_RATES, DEFAULT_TAX }
