// ─────────────────────────────────────────────────────────────────────────
// PRECIOS EN PANTALLA — ¿se dibuja el precio de una comida?
//
// En una unidad DUAL SIMPLE (comedor + hospital, formato simple) el precio no
// se muestra a quien está en la fila o en la cocina. Es una regla VISUAL: la API,
// la copia local y los reportes siguen llevando el precio.
//
// Dos reglas, no una:
//   · PANTALLA (`muestraPrecio`): depende del ROL. Lo ven los roles con
//     `precios_en_dual` en shared/permissions.json (super_admin, admin_empresa,
//     adc); el resto no lo ve en una dual simple.
//   · TICKET (`muestraPrecioEnTicket`): no depende del rol. Un ticket se puede
//     imprimir y quien lo tenga en la mano ve el precio, así que en dual simple no
//     lo ve NADIE. Es la misma regla del ticket impreso (`ocultaPrecioDeTicket`).
//
// 🚨 `ocultaPrecio` viene de `ocultaPrecioDeTicket(fila)`: true = es dual simple,
// false = no lo es, null = TODAVÍA NO SE SABE. Un default no es un valor conocido:
// mientras no se sabe, NO se dibuja (solo un `false` exacto muestra el precio).
// Ver CLAUDE.md → Dos trampas que ya se repitieron tres veces.
// ─────────────────────────────────────────────────────────────────────────
import { vePreciosEnDual } from '../context/permissions'
import { ocultaPrecioDeTicket } from './vales'

/* `ocultaPrecio` de una unidad ya cargada (la de `useUnidad`); null mientras no llega. */
export const ocultaPrecioDeUnidad = (unidad) => (unidad ? ocultaPrecioDeTicket(unidad) : null)

/* Pantalla. Un rol que SÍ ve precios en una dual no espera a saber la unidad: lo ve siempre.
   Los demás solo cuando se sabe, con certeza, que la unidad NO es dual simple. */
export const muestraPrecio = ({ rol, ocultaPrecio }) =>
  vePreciosEnDual(rol) || ocultaPrecio === false

/* Ticket (en pantalla o impreso): solo un `false` exacto lo muestra, sea cual sea el rol. */
export const muestraPrecioEnTicket = (ocultaPrecio) => ocultaPrecio === false
