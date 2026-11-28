// Perfiles de comanda (formatos de captura por unidad).
// Los datos viven en shared/comandaProfiles.json — FUENTE ÚNICA que este
// archivo y server/lib/comandaProfiles.js leen. Aquí solo se resuelven los
// catálogos compartidos. Ver CLAUDE.md → Personalización por cliente.
import datos from '../../../shared/comandaProfiles.json'

// `optionsRef` apunta al catálogo compartido; se convierte en `options` para
// que las pantallas lo lean igual que antes.
const conOpciones = f =>
  f.optionsRef ? { ...f, options: datos.catalogos[f.optionsRef] || [] } : f

export const COMANDA_PROFILES = Object.fromEntries(
  Object.entries(datos.profiles).map(([key, p]) =>
    [key, { ...p, fields: p.fields.map(conOpciones) }]))

// Perfil por defecto seguro si la unidad no tiene modo (o trae uno desconocido).
export const profileOf = mode => COMANDA_PROFILES[mode] || COMANDA_PROFILES.simple
