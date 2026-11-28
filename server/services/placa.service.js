// ─────────────────────────────────────────────────────────────────────────
// SERVICE de la placa mensual — las reglas. Ver CLAUDE.md → Placa mensual.
// ─────────────────────────────────────────────────────────────────────────
const comandasRepo = require('../repositories/comandas.repo')
const repo = require('../repositories/placa.repo')
const { ofrecePlaca, mesCompleto, unDia, dietasPorDia, httpError } = require('../lib/placa')
const { llenarPlantilla } = require('../lib/placaXlsx')
const { armarDetalle } = require('../lib/placaDetallado')
const { construirLibro } = require('../lib/placaDetalladoXlsx')
const { toYmd } = require('../lib/dates')

/* Lo que comparten los dos reportes de la placa: una sola unidad, un periodo real (el mes, o el día del
   Reporte Detallado) y que la unidad la entregue. Se valida el periodo ANTES de tocar la base. */
async function unidadYPeriodo(clientId, valor, calcular = mesCompleto) {
  if (!clientId) throw httpError(400, 'Elige una unidad: la placa es de una sola unidad')
  const periodo = calcular(valor)
  const client = await comandasRepo.getClient(clientId)
  if (!client) throw httpError(400, 'Empresa no encontrada')
  if (!ofrecePlaca(client))
    throw httpError(400, 'La placa mensual es de las unidades Demo Simple y de las duales (comedor y hospital)')
  return { client, periodo }
}

/* Lo que cuenta cada día el Reporte Mensual: cobros del Scanner + comandas (una por charola o sus raciones). */
async function dietasDelMes(client, periodo) {
  const [compras, comandas] = await Promise.all([
    repo.comprasPorDia(client.id, periodo.from, periodo.to),
    repo.comandasPorDia(client.id, periodo.from, periodo.to),
  ])
  return dietasPorDia({
    compras:  compras.map(f => ({ dia: toYmd(f.dia), n: f.n })),
    comandas: comandas.map(f => ({ dia: toYmd(f.dia), n: f.n })),
  }, periodo)
}

/* La placa mensual de UNA unidad. Devuelve { buffer, filename, total, costo, dias }.
   · Solo unidades Demo Simple o duales (`ofrecePlaca`).
   · El costo unitario es el PRECIO DEL SERVICIO BASE de la unidad (el de Configuración → Facturación,
     «Comida Hospital» en Demo Simple). Sin él no hay costo que poner y NO se inventa uno. */
async function buildPlacaMensual({ clientId, mes }) {
  const { client, periodo } = await unidadYPeriodo(clientId, mes)

  if (!client.charge_base_service)
    throw httpError(400, 'Falta el servicio base de la unidad: se pone en Configuración → Facturación. Es el costo unitario de la placa')
  const servicio = await comandasRepo.findClientService(client.id, client.charge_base_service)
  const costo = Number(servicio?.price)
  if (!servicio || !(costo > 0))
    throw httpError(400, `El servicio base «${client.charge_base_service}» ya no está en el catálogo de la unidad o no tiene precio: revisa Configuración → Facturación`)

  const dias = await dietasDelMes(client, periodo)

  return {
    buffer: await llenarPlantilla({ periodo, dias, costo, unidad: client.name }),
    filename: `placa_mensual_${mes}.xlsx`,
    unidad: client.name, total: dias.reduce((s, n) => s + n, 0), costo, dias,
  }
}

/* El REPORTE DETALLADO de UN DÍA: por servicio (Desayuno, Comida, Cena) y por piso, cuántas dietas de cada
   tipo — la solicitud de alimentos de papel, de ese día. No lleva costo: es un reporte de cantidades. El total de
   ese día tiene que ser el del Reporte Mensual: se comprueba aquí (`diasQueNoCuadran`) y no va en el archivo. */
async function buildPlacaDetallado({ clientId, fecha }) {
  const { client, periodo } = await unidadYPeriodo(clientId, fecha, unDia)

  const [charolas, cantidad, compras, comprasDia, comandasDia] = await Promise.all([
    repo.charolasPorPiso(client.id, periodo.from, periodo.to),
    repo.racionesPorCantidad(client.id, periodo.from, periodo.to),
    repo.comprasPorDiaYServicio(client.id, periodo.from, periodo.to),
    repo.comprasPorDia(client.id, periodo.from, periodo.to),
    repo.comandasPorDia(client.id, periodo.from, periodo.to),
  ])
  const estructura = armarDetalle({
    charolas: charolas.map(f => ({ dia: toYmd(f.dia), meal: f.meal, piso: f.piso, dieta: f.dieta, n: f.n, vales: f.vales })),
    cantidad: cantidad.map(f => ({ dia: toYmd(f.dia), meal: f.meal, concepto: f.concepto, n: f.n })),
    compras:  compras.map(f => ({ dia: toYmd(f.dia), servicio: f.servicio, n: f.n })),
  }, periodo)
  // Lo que cuenta el Reporte Mensual para ese día (las mismas consultas, acotadas al día)
  const placaDelDia = [...comprasDia, ...comandasDia].reduce((s, f) => s + (Number(f.n) || 0), 0)

  const { buffer, totalDia } = await construirLibro({ unidad: client.name, fecha, estructura })
  // El cuadre ya no va en el archivo: si el día no coincide con el Reporte Mensual, se avisa en el registro del servidor
  if (totalDia !== placaDelDia) console.warn(`[placa] El detallado de ${fecha} (unidad ${client.id}) suma ${totalDia} y el Reporte Mensual ${placaDelDia}`)
  return {
    buffer, filename: `placa_detallado_${fecha}.xlsx`,
    unidad: client.name, total: placaDelDia, diasQueNoCuadran: totalDia === placaDelDia ? 0 : 1,
  }
}

module.exports = { buildPlacaMensual, buildPlacaDetallado }
