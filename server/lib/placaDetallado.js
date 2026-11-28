// ─────────────────────────────────────────────────────────────────────────
// REPORTE MENSUAL DETALLADO de la placa — las reglas puras (sin SQL ni Excel).
// Ver CLAUDE.md → Placa mensual.
//
// Es el equivalente MENSUAL de la «Solicitud de alimentos» de papel del hospital: por día, por
// servicio (desayuno, comida, cena) y por piso, cuántas dietas de cada tipo. Lo que NO tiene piso
// ni dieta (foráneos, colaciones, comedor) va en renglones aparte, de modo que el total de cada día
// sea EXACTAMENTE el del Reporte Mensual: `Cuadre` lo demuestra.
// ─────────────────────────────────────────────────────────────────────────
const { CONCEPTO_FORANEOS } = require('./vales')

const SERVICIOS = ['desayuno', 'comida', 'cena']
const ETIQUETA_SERVICIO = { desayuno: 'DESAYUNO', comida: 'COMIDA', cena: 'CENA' }

const sinAcentos = (t) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '')

/* ── PISOS ────────────────────────────────────────────────────────────────
   El piso se captura como TEXTO LIBRE («Planta Baja», «Segundo Piso», «Cuarto Piso - Quemados», «5»,
   «154»…). Para el reporte se normaliza a una columna: PB, 1er, 2do, 3ro… y lo que no se reconoce
   cae en «Otros». Parche mientras no exista un catálogo de pisos (docs/BACKLOG.md → U26).
   · Lo que va tras « - » es el ÁREA dentro del piso («Cuarto Piso - Quemados» y «Cuarto Piso -
     Infectología» son el mismo 4to piso).
   · Un número de 1 o 2 cifras es un PISO (el formulario dice «Ej. 5, PB…»); uno de 3 o más cifras
     (154, 303, 609) es una CAMA del formulario viejo y NO se adivina por su primer dígito: va a «Otros». */
const ORDINALES = { primer: 1, primero: 1, segundo: 2, tercer: 3, tercero: 3, cuarto: 4, quinto: 5, sexto: 6,
                    septimo: 7, octavo: 8, noveno: 9, decimo: 10 }
const SUFIJO = { 1: '1er', 2: '2do', 3: '3ro', 4: '4to', 5: '5to', 6: '6to', 7: '7mo', 8: '8vo', 9: '9no', 10: '10mo' }
const etiquetaDePiso = (n) => SUFIJO[n] || `${n}º`

const OTROS = Object.freeze({ clave: 'otros', etiqueta: 'Otros', orden: 1000 })
const PB = Object.freeze({ clave: 'pb', etiqueta: 'PB', orden: 0 })
const delPiso = (n) => ({ clave: String(n), etiqueta: etiquetaDePiso(n), orden: n })

function normalizarPiso(texto) {
  const t = sinAcentos(texto).toLowerCase().replace(/\s+/g, ' ').trim()
  if (!t) return OTROS
  const base = t.split(/\s[-–—]\s/)[0].trim()          // se descarta el área: «cuarto piso - quemados»
  if (/\b(planta\s*baja|pb|p\.\s?b\.?)(?!\w)/.test(base) || /^p\.?b\.?$/.test(base)) return PB
  for (const palabra of base.split(/[^a-z]+/)) if (ORDINALES[palabra]) return delPiso(ORDINALES[palabra])
  const num = /^(?:piso\s*)?(\d{1,2})(?:\s*(?:er|ro|do|to|mo|vo|no|º|°|a|o))?(?:\s*piso)?$/.exec(base)
  if (num && Number(num[1]) >= 1 && Number(num[1]) <= 20) return delPiso(Number(num[1]))
  return OTROS
}

/* ── COMEDOR ──────────────────────────────────────────────────────────────
   Un cobro del Scanner trae el NOMBRE de su servicio, no el turno: «Desayuno», «Comida», «Cena Madrugada»,
   «Desayunito»… Se clasifica por el nombre; lo que no se reconoce no se pierde: cuenta en el total del día
   en un renglón propio. */
function servicioDeCompra(nombre) {
  const t = sinAcentos(nombre).toLowerCase()
  if (/desayun/.test(t)) return 'desayuno'
  if (/comida|almuerzo/.test(t)) return 'comida'
  if (/cena/.test(t)) return 'cena'
  return null
}

const ETIQUETA_COLACION = { colacion_matutina: 'Colación matutina', colacion_vespertina: 'Colación vespertina' }

const inc = (obj, claves, n) => {
  let o = obj
  claves.slice(0, -1).forEach(k => { o = (o[k] ||= {}) })
  const ultima = claves[claves.length - 1]
  o[ultima] = (o[ultima] || 0) + n
}
const vacio = () => ({ celdas: {}, sinPiso: {}, colac: {}, valesPiso: {}, otrosComedor: 0 })
const diaDe = (f) => String(f.dia).slice(0, 10)

/* Junta lo que llega de la base y lo reparte por día. Entradas (una fila por combinación):
     charolas: [{ dia, meal, piso, dieta, n, vales }] comandas por charola (por piso, vales de pacientes); `vales` = de las `n`, cuántas vienen de un vale
     cantidad: [{ dia, meal, concepto, n }]            comandas por cantidad (foráneos, colaciones, Hermanos…)
     compras:  [{ dia, servicio, n }]                  cobros del Scanner
   Salida: las columnas del mes (pisos, dietas, renglones sin piso) y un bloque por día + el del mes.
   Todo lo que entra se cuenta una vez: la suma del día = charolas + raciones + cobros. */
function armarDetalle({ charolas = [], cantidad = [], compras = [] }, periodo) {
  // Un mes (`dias` días desde el 1) o, si el periodo trae `fechas`, esos días tal cual (el reporte de UN día)
  const fechas = periodo.fechas || Array.from({ length: periodo.dias }, (_, i) => `${periodo.from.slice(0, 7)}-${String(i + 1).padStart(2, '0')}`)
  const dias = fechas.map((dia, i) => ({ numero: i + 1, dia, ...vacio() }))
  const mes = vacio()
  const dePeriodo = (f) => dias.find(d => d.dia === diaDe(f))
  const pisos = new Map(), dietas = new Set(), conceptos = new Set(), colaciones = new Set()
  let hayForaneos = false, hayComedor = false, hayVales = false

  const anota = (d, rutaDia, n) => { inc(d, rutaDia, n); inc(mes, rutaDia, n) }

  for (const f of charolas) {
    const d = dePeriodo(f); const n = Number(f.n) || 0
    if (!d || !n) continue
    if (!SERVICIOS.includes(f.meal)) { colaciones.add(f.meal); anota(d, ['colac', f.meal], n); continue }
    const piso = normalizarPiso(f.piso)
    const dieta = String(f.dieta ?? '').trim() || '(sin dieta)'
    pisos.set(piso.clave, piso); dietas.add(dieta)
    anota(d, ['celdas', dieta, f.meal, piso.clave], n)
    // Informativo: cuántas de esas charolas vienen de un vale de pacientes (ya están contadas en `celdas`; NO se suman aparte)
    const vales = Math.min(Number(f.vales) || 0, n)
    if (vales) { anota(d, ['valesPiso', f.meal, piso.clave], vales); hayVales = true }
  }
  for (const f of cantidad) {
    const d = dePeriodo(f); const n = Number(f.n) || 0
    if (!d || !n) continue
    if (!SERVICIOS.includes(f.meal)) { colaciones.add(f.meal); anota(d, ['colac', f.meal], n); continue }
    if (f.concepto === CONCEPTO_FORANEOS) { hayForaneos = true; anota(d, ['sinPiso', 'foraneos', f.meal], n) }
    else { const c = f.concepto || 'Otras raciones'; conceptos.add(c); anota(d, ['sinPiso', `c:${c}`, f.meal], n) }
  }
  for (const f of compras) {
    const d = dePeriodo(f); const n = Number(f.n) || 0
    if (!d || !n) continue
    hayComedor = true
    const meal = servicioDeCompra(f.servicio)
    if (meal) anota(d, ['sinPiso', 'comedor', meal], n)
    else { d.otrosComedor += n; mes.otrosComedor += n }
  }

  const columnasPiso = [...pisos.values()].sort((a, b) => a.orden - b.orden)
  const filasSinPiso = [
    ...(hayForaneos ? [{ clave: 'foraneos', etiqueta: 'Vales para foráneos' }] : []),
    ...(hayComedor ? [{ clave: 'comedor', etiqueta: 'Servicio de Comedor' }] : []),
    ...[...conceptos].sort().map(c => ({ clave: `c:${c}`, etiqueta: c })),
  ]
  const filasColacion = [...colaciones].sort().map(k => ({ clave: k, etiqueta: ETIQUETA_COLACION[k] || k }))
  return {
    pisos: columnasPiso,
    dietas: [...dietas].sort((a, b) => a.localeCompare(b, 'es')),
    filasSinPiso, filasColacion,
    hayOtrosComedor: mes.otrosComedor > 0,
    hayVales,
    dias, mes,
  }
}

/* Los totales de UN bloque (un día o el mes) contra las columnas del reporte. Es lo único que suma:
   el Excel y las pruebas leen de aquí, así que no pueden discrepar. */
function totalesDeBloque(bloque, estructura) {
  const celda = (dieta, meal, piso) => bloque.celdas[dieta]?.[meal]?.[piso] || 0
  const porDieta = {}, porPiso = {}, sinPiso = {}, totalServicio = {}, colac = {}, valesPiso = {}, totalVales = {}
  for (const meal of SERVICIOS) {
    porPiso[meal] = {}
    valesPiso[meal] = {}
    for (const p of estructura.pisos) valesPiso[meal][p.clave] = bloque.valesPiso[meal]?.[p.clave] || 0
    totalVales[meal] = estructura.pisos.reduce((s, p) => s + valesPiso[meal][p.clave], 0)
    for (const p of estructura.pisos) porPiso[meal][p.clave] = estructura.dietas.reduce((s, d) => s + celda(d, meal, p.clave), 0)
  }
  for (const d of estructura.dietas) {
    porDieta[d] = {}
    for (const meal of SERVICIOS) porDieta[d][meal] = estructura.pisos.reduce((s, p) => s + celda(d, meal, p.clave), 0)
  }
  for (const f of estructura.filasSinPiso) {
    sinPiso[f.clave] = {}
    for (const meal of SERVICIOS) sinPiso[f.clave][meal] = bloque.sinPiso[f.clave]?.[meal] || 0
  }
  for (const meal of SERVICIOS)
    totalServicio[meal] = estructura.dietas.reduce((s, d) => s + porDieta[d][meal], 0)
      + estructura.filasSinPiso.reduce((s, f) => s + sinPiso[f.clave][meal], 0)
  for (const f of estructura.filasColacion) colac[f.clave] = bloque.colac[f.clave] || 0
  const totalDia = SERVICIOS.reduce((s, m) => s + totalServicio[m], 0)
    + estructura.filasColacion.reduce((s, f) => s + colac[f.clave], 0) + (bloque.otrosComedor || 0)
  return { porDieta, porPiso, sinPiso, totalServicio, colac, valesPiso, totalVales, otrosComedor: bloque.otrosComedor || 0, totalDia }
}

module.exports = {
  SERVICIOS, ETIQUETA_SERVICIO, normalizarPiso, servicioDeCompra, armarDetalle, totalesDeBloque, etiquetaDePiso,
}
