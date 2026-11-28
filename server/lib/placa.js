// ─────────────────────────────────────────────────────────────────────────
// LA PLACA MENSUAL — las reglas puras (sin SQL ni Excel). Ver CLAUDE.md → Placa mensual.
//
// La placa es el reporte mensual que se entrega al hospital: UNA fila con cuántas dietas se
// entregaron cada día —todas, de comedor y de hospital—, su total, el costo unitario y el
// subtotal. Es exclusiva de las unidades DEMO SIMPLE y de las DUALES.
// ─────────────────────────────────────────────────────────────────────────
const { M, tiene } = require('./modulos')

const httpError = (status, message) => Object.assign(new Error(message), { status })

/* ¿Esta unidad entrega placa? Dos familias, y las dos son de FORMATO SIMPLE sin censo… salvo la dual,
   que lo es por tener los dos módulos:
     · DUAL (comedor + hospital): lleva las cifras de los dos.
     · DEMO SIMPLE (hospital, formato simple, sin censo): lleva las de hospital.
   Demo Company C (detallado y con censo) y las unidades de solo comedor o retail NO la tienen.
   El cliente tiene su copia en `client/src/utils/reportes.js`; `placaCableado.test.js` las compara. */
function ofrecePlaca(client) {
  if (!client) return false
  const hospital = tiene(client.type, M.HOSPITAL)
  const dual = hospital && tiene(client.type, M.COMEDOR)
  const hospitalSimple = hospital && client.comanda_mode !== 'detailed' && !client.uses_census
  return dual || hospitalSimple
}

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
               'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE']

const dos = (n) => String(n).padStart(2, '0')

/* 'YYYY-MM' → el mes completo: de qué día a qué día y cuántos días tiene. Es estricto: un texto que
   no sea un mes real (`2026-13`, `octubre`) NO se adivina, porque la placa se firma. */
function mesCompleto(mes) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(mes ?? ''))
  const numero = m ? Number(m[2]) : 0
  if (!m || numero < 1 || numero > 12)
    throw httpError(400, 'Indica el mes de la placa (AAAA-MM)')
  const anio = Number(m[1])
  const dias = new Date(Date.UTC(anio, numero, 0)).getUTCDate()   // día 0 del mes siguiente = último de este
  return { anio, mes: numero, dias, nombre: MESES[numero - 1], from: `${anio}-${dos(numero)}-01`, to: `${anio}-${dos(numero)}-${dos(dias)}` }
}

/* 'YYYY-MM-DD' → un solo día, con la misma forma que el mes (para el Reporte Detallado, que es de UN día).
   Estricto: una fecha que no exista (`2026-02-30`) no se adivina. */
function unDia(fecha) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fecha ?? ''))
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null
  if (!m || d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3]))
    throw httpError(400, 'Indica el día del reporte (AAAA-MM-DD)')
  return { anio: Number(m[1]), mes: Number(m[2]), dias: 1, nombre: MESES[Number(m[2]) - 1], from: fecha, to: fecha, fechas: [fecha] }
}

/* «01 AL 31 DE OCTUBRE DE 2026»: el encabezado de la tabla. */
const textoPeriodo = (p) => `01 AL ${dos(p.dias)} DE ${p.nombre} DE ${p.anio}`

/* Dietas entregadas por día. Todo cuenta, sin excepción:
     · los cobros del Scanner (comedor): uno por cobro aprobado;
     · las comandas del hospital: una por charola, o las N raciones de una comanda por cantidad
       (foráneos, colaciones, Hermanos/Residentes).
   Un vale con fecha de otro día cuenta en SU día. Devuelve un arreglo con un lugar por día del mes
   (índice 0 = día 1); un día sin nada es 0. Lo que caiga fuera del mes se ignora. */
function dietasPorDia({ compras = [], comandas = [] }, periodo) {
  const dias = Array(periodo.dias).fill(0)
  const sumar = (filas, cuanto) => {
    for (const f of filas) {
      const d = Number(String(f.dia).slice(8, 10))
      if (String(f.dia).slice(0, 7) !== periodo.from.slice(0, 7) || !(d >= 1 && d <= periodo.dias)) continue
      dias[d - 1] += Number(cuanto(f)) || 0
    }
  }
  sumar(compras, f => f.n)
  sumar(comandas, f => f.n)
  return dias
}

module.exports = { ofrecePlaca, mesCompleto, unDia, textoPeriodo, dietasPorDia, MESES, httpError }
