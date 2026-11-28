// Identidad visual por cliente en el FRONT (logo de la barra superior).
// El dato vive en shared/reportBrands.json y lo lee también el generador de
// Excel (server/lib/excelBrand.js): una sola definición para los dos lados.
import datos from '../../../shared/reportBrands.json'

export const BRANDS = datos.brands

export const brandOf = key => BRANDS[key] || BRANDS.operador

/**
 * Logo del cliente para la barra superior, o null si su marca no lo muestra
 * (`operador` = unidad sin identidad propia; basta la del operador en el sidebar).
 */
export const logoDeCliente = (key) => {
  const b = brandOf(key)
  return b.mostrarEnBarra ? b.logo : null
}
