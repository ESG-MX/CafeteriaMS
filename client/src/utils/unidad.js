// ─────────────────────────────────────────────────────────────────────────
// CONFIGURACIÓN DE LA UNIDAD — la parte pura (sin React y sin axios).
//
// 🚨 Un DEFAULT no es un valor conocido. Los defaults de aquí se aplican a una
// fila que YA llegó; mientras no llegue, quien pregunta debe ver `null` y no
// dibujar nada. Con un default de arranque, Cocina avisaba de QZ en una unidad
// de etiquetas, Comandas pintaba el formulario individual en una con censo y
// Reportes mostraba los de comedor a un hospital.
// Ver CLAUDE.md → Dos trampas que ya se repitieron tres veces.
// ─────────────────────────────────────────────────────────────────────────

import { M, tiene } from '../context/modulos'

export const MSG_CONFIG =
  'No se pudo leer la configuración de la unidad. Recarga la pantalla.'

const json = (v, fallback) => {
  try {
    const x = JSON.parse(v ?? '')
    return x && typeof x === 'object' ? x : fallback
  } catch { return fallback }
}

/* La fila de `clients` con sus campos derivados. Los nombres de la BD se
   conservan TAL CUAL y lo normalizado va en camelCase: así nada se pierde por
   el camino —el error de leer una columna que nadie seleccionó ya mordió dos
   veces— y se distingue de un vistazo qué viene crudo y qué viene resuelto. */
export function normalizarUnidad(fila) {
  if (!fila) return null
  const tipo = fila.type || 'comedor'
  return {
    ...fila,
    tipo,
    /* El tipo es un CONJUNTO de módulos: una unidad 'comedor,hospital' ES las dos
       cosas. Antes `tipo === 'hospital'` la dejaba sin Facturación ni Cocina. */
    esHospital: tiene(tipo, M.HOSPITAL),
    esRetail:   tiene(tipo, M.RETAIL),

    modoComanda:    fila.comanda_mode      || 'simple',
    ticketTemplate: fila.ticket_template   || 'auto',
    modoImpresion:  fila.kitchen_print_mode || 'thermal',
    modoSemana:     fila.week_mode         || 'lunes',
    marcaReporte:   fila.report_brand      || 'operador',
    horaCierre:     fila.close_time        || '22:00',
    offsetHorario:  fila.timezone_offset ?? -6,

    autoMeal:            !!fila.auto_meal,
    usaCenso:            !!fila.uses_census,
    autoCargo:           !!fila.auto_charge,
    gestionaDietas:      !!fila.manages_diets,
    impresionSilenciosa: fila.silent_print !== 0,
    // Apagado: no se imprime ticket ni se conecta QZ (Demo Company A usa su térmica
    // para retail, no para el comedor).
    imprimeTicket:       fila.print_ticket !== 0,

    // Servicios contratados y vigentes de la unidad (los de baja no se ofrecen)
    servicios: (fila.services || [])
      .filter(s => s.service_active !== 0)
      .map(s => ({ id: s.service_type_id, name: s.service_name, price: s.service_price })),

    extrasMap:   json(fila.charge_extras_map, {}),
    bulkMap:     json(fila.charge_bulk_map, {}),
    areasDobles: (() => {
      const a = json(fila.charge_double_areas, [])
      return Array.isArray(a) ? a : []
    })(),
  }
}

/* Comparte la petición EN VUELO por unidad: Configuración monta cuatro
   secciones a la vez y cada una pedía la misma fila por su cuenta.
   ⚠️ No es un caché — la entrada se borra al resolverse, así que un montaje
   posterior vuelve a preguntar. Un caché de verdad dejaría la pantalla
   mostrando el ajuste anterior después de guardarlo. */
const enVuelo = new Map()

export function pedirUnidad(clientId, traerFila) {
  const k = String(clientId)
  if (enVuelo.has(k)) return enVuelo.get(k)
  const p = Promise.resolve()
    .then(traerFila)
    .then(normalizarUnidad)
    .finally(() => enVuelo.delete(k))
  enVuelo.set(k, p)
  return p
}
