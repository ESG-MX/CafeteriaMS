// Perfiles de comanda (servidor) — validación de campos obligatorios.
// Los datos viven en shared/comandaProfiles.json — FUENTE ÚNICA que este
// archivo y client/src/config/comandaProfiles.js leen. Los obligatorios se
// DERIVAN de los campos: antes se copiaban a mano y podían desincronizarse.
// Ver CLAUDE.md → Personalización por cliente.
const datos = require('../../shared/comandaProfiles.json')

const PROFILES = Object.fromEntries(
  Object.entries(datos.profiles).map(([key, p]) =>
    [key, { required: p.fields.filter(f => f.required).map(f => f.key) }]))

const profileOf = mode => PROFILES[mode] || PROFILES.simple

module.exports = { PROFILES, profileOf, CATALOGOS: datos.catalogos }
