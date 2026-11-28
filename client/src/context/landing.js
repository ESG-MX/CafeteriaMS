// Pantalla de aterrizaje tras iniciar sesión. Lógica PURA (sin React) para que
// se pueda probar: de esto depende que los KIOSCOS puedan apuntar a la raíz del
// dominio en vez de a una ruta fija. Ver CLAUDE.md → Nomenclatura.
import { canSee, F } from './permissions'

/* Por defecto se aterriza en el primer elemento visible del menú, pero los roles
   OPERATIVOS van a su pantalla de trabajo: quien cobra quiere el campo de cobro
   listo, no un KPI. Cada preferencia se valida con canSee; si no aplica al tipo
   de unidad, cae al primer elemento visible. */
export const LANDING = {
  // En hospital el Scanner no aplica (canSee lo esconde): el ADC aterriza en
  // Vales, que ahí es su trabajo. En comedor gana Scanner por ir primero.
  adc:      [F.SCANNER, F.VALES],
  scanner:  [F.SCANNER],
  cocina:   [F.COCINA],
  comandas: [F.COMANDAS],
}

/**
 * Ruta donde debe caer `session`. `items` son los elementos de menú
 * ({ to, feature }) — se reciben como parámetro para no importar el layout.
 * Devuelve null si la sesión no alcanza NINGUNA pantalla.
 */
export function landingFor(session, items = []) {
  if (!session) return null
  const preferida = (LANDING[session.role] || []).find(f => canSee(session, f))
  return items.find(i => i.feature === preferida)?.to
      ?? items.find(i => canSee(session, i.feature))?.to
      ?? null
}
