// ─────────────────────────────────────────────────────────────────────────
// QUÉ SE MUESTRA en Configuración → Facturación. Puro, porque vitest no monta
// React. Ver CLAUDE.md → Captura por piso.
//
// 🔑 La pestaña nació para Demo Company C (formato DETALLADO: colaciones, áreas que
// siempre van dobles, servicios por cantidad y porciones dobles). Una unidad de
// formato SIMPLE —el hospital Demo Simple— cobra UN solo servicio por charola, así
// que ve solo lo común y esas cuatro opciones quedan en «Opciones avanzadas»,
// plegadas. NO se quitan: colaciones y servicios por cantidad funcionan en
// cualquier hospital, y sin pantalla no habría cómo configurarlos.
// ─────────────────────────────────────────────────────────────────────────

// La regla es el FORMATO de la unidad, no si es dual ni si lleva censo.
export const esVistaReducida = (unidad) => (unidad?.modoComanda ?? 'simple') !== 'detailed'

const hayValor = (mapa) =>
  Object.values(mapa && typeof mapa === 'object' ? mapa : {}).some(v => String(v ?? '').trim() !== '')

/* ¿Hay algo configurado en las opciones avanzadas? Si lo hay y están plegadas,
   la pantalla lo avisa: una opción que SIGUE cobrando sin que nadie la vea es lo
   que esta pantalla no debe permitir. */
export const tieneAvanzadas = (cfg) =>
  String(cfg?.charge_colacion_service ?? '').trim() !== ''
  || (Array.isArray(cfg?.charge_double_areas) && cfg.charge_double_areas.length > 0)
  || hayValor(cfg?.charge_bulk_map)
  || hayValor(cfg?.charge_extras_map)

/* Cargo automático encendido SIN servicio base: nada se cobra y no truena nada.
   Es el olvido más caro del alta de un hospital (cada charola sale «Sin servicio
   asignar» y se factura de menos). */
export const faltaServicioBase = (cfg) =>
  Boolean(cfg?.auto_charge) && String(cfg?.charge_base_service ?? '').trim() === ''

export const TEXTO_CARGO_CENSO =
  'Al confirmar la revisión del censo, cada comanda nace con su servicio. '
  + 'Cocina lo puede cambiar después (ej. a Dieta Especial).'

export const TEXTO_CARGO_PISO =
  'Cada dieta que se registra por piso nace con su servicio. '
  + 'El ADC puede cambiarlo después en Cocina.'

export const textoCargoAutomatico = (reducida) => reducida ? TEXTO_CARGO_PISO : TEXTO_CARGO_CENSO

/* Un servicio se guarda por NOMBRE. Si después se renombra o se da de baja, lo
   guardado queda apuntando a algo que ya no existe: el cobro no encuentra el
   servicio y la comanda sale SIN cargo, y un <select> sin esa opción mostraba
   «— Ninguno —», es decir, MENTÍA sobre lo que hay guardado (visto el 14-oct:
   la base decía «Desayunito» y la pantalla «Ninguno»).
   Devuelve el nombre huérfano, o '' si está vacío o sí existe en el catálogo. */
export const esHuerfano = (valor, servicios) => {
  const v = String(valor ?? '').trim()
  if (!v) return ''
  const hay = (Array.isArray(servicios) ? servicios : []).some(s => s?.service_name === v)
  return hay ? '' : v
}

/* Al CARGAR la configuración, lo guardado que ya no está en el catálogo se QUITA de lo
   que muestra la pantalla: el selector ofrece solo lo que existe hoy, y lo viejo no se
   disfraza ni se ofrece. Devuelve la configuración limpia y qué se quitó (para avisarlo:
   quitar en silencio sería esconder que había algo roto). Al guardar, la base queda limpia. */
export function limpiarHuerfanos(cfg, servicios) {
  const quitados = { base: '', otros: [] }
  if (!cfg) return { cfg, quitados }
  const quita = (valor, esBase) => {
    const h = esHuerfano(valor, servicios)
    if (!h) return valor ?? ''
    if (esBase) quitados.base = h
    else if (!quitados.otros.includes(h)) quitados.otros.push(h)
    return ''
  }
  const limpio = { ...cfg }
  limpio.charge_base_service = quita(cfg.charge_base_service, true)
  limpio.charge_colacion_service = quita(cfg.charge_colacion_service, false)
  for (const campo of ['charge_bulk_map', 'charge_extras_map']) {
    const mapa = cfg[campo] && typeof cfg[campo] === 'object' ? cfg[campo] : {}
    limpio[campo] = Object.fromEntries(Object.entries(mapa).map(([k, v]) => [k, quita(v, false)]))
  }
  return { cfg: limpio, quitados }
}
