// ─────────────────────────────────────────────────────────────────────────
// REGLAS DE CARGO de una comanda de hospital. PURAS: no tocan la base.
//
// `areaVaDoble` vive aquí porque la usan DOS módulos y dicen la misma verdad:
// la facturación (¿cobro 2 × $73?) y el conteo de charolas de la recepción
// (¿el resumen dice 24 o 12?). Si divergieran, pediatría se facturaría doble
// y se contaría simple, y cada entrega saldría como faltante.
// Ver CLAUDE.md → Cargo automático al confirmar el censo.
// ─────────────────────────────────────────────────────────────────────────

/* Compara sin acentos ni mayúsculas: la lista de áreas se teclea en
   Configuración y el área viene del catálogo, así que un "UMAE " con espacio
   dejaría de facturar la mitad sin que nadie lo note. */
const normaliza = (s) => String(s ?? '').trim().toLowerCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')

function areasDobles(client) {
  try {
    const l = JSON.parse(client?.charge_double_areas || '[]')
    return Array.isArray(l) ? l.map(normaliza).filter(Boolean) : []
  } catch { return [] }
}

const areaVaDoble = (client, department) => {
  const a = normaliza(department)
  return Boolean(a) && areasDobles(client).includes(a)
}

const porcionesMarcadas = (comanda) =>
  String(comanda?.double_portion || '').split(',').map(s => s.trim()).filter(Boolean)

const mapaExtras = (client) => {
  try { return JSON.parse(client?.charge_extras_map || '{}') || {} } catch { return {} }
}

/* QUÉ se le cobra a una comanda del censo: nombres de servicio y cantidad.
   Los precios los resuelve quien llame contra el catálogo de la unidad — aquí
   no hay base de datos, así que la regla se prueba sin dobles.
   Un nombre que no exista en el catálogo NO factura: la comanda se registra
   para cocina igual y el ADC corrige el cargo. */
function planDeCargos(client, comanda) {
  if (!client?.auto_charge) return []

  /* Se acumula por servicio: varios conceptos operativos caen en el mismo
     servicio facturable (carbohidrato y fruta → Servicios Adicionales), y ahí
     `qty` suma en vez de generar dos renglones iguales. La clave va normalizada
     para que dos grafías del mismo servicio no se separen. */
  const plan = new Map()
  const sumar = (nombre, n) => {
    const k = normaliza(nombre)
    if (!k) return
    const y = plan.get(k)
    if (y) y.qty += n
    else plan.set(k, { nombre: String(nombre).trim(), qty: n })
  }

  /* Doble charola = dos charolas completas, no un extra. O que el ÁREA vaya
     siempre doble (pediatría: una al paciente y otra al acompañante).
     🚨 Es un OR, no un producto: la marca y la regla dicen lo mismo, así que
     una comanda de esa área con `double_tray` sigue siendo 2, no 4. */
  const doble = comanda?.double_tray || areaVaDoble(client, comanda?.department)
  sumar(client.charge_base_service, doble ? 2 : 1)

  // Cada opción marcada cobra SU servicio: proteína $35, carbohidrato $5…
  const mapa = mapaExtras(client)
  for (const op of porcionesMarcadas(comanda)) sumar(mapa[op], 1)

  return [...plan.values()]
}

module.exports = { areaVaDoble, planDeCargos }
