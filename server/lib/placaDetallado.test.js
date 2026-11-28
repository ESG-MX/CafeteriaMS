import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* REPORTE MENSUAL DETALLADO: las reglas puras. Ver CLAUDE.md → Placa mensual. */
const require = createRequire(import.meta.url)
const { normalizarPiso, servicioDeCompra, armarDetalle, totalesDeBloque } = require('./placaDetallado')
const { mesCompleto, dietasPorDia } = require('./placa')

describe('normalizar el piso (texto libre → una columna)', () => {
  const clave = (t) => normalizarPiso(t).clave
  const etiqueta = (t) => normalizarPiso(t).etiqueta

  it.each([
    ['Planta Baja', 'PB'], ['planta baja', 'PB'], ['PB', 'PB'], ['P.B.', 'PB'], ['Piso Planta Baja', 'PB'], ['  PLANTA   BAJA ', 'PB'],
  ])('«%s» es PB', (t, esperado) => expect(etiqueta(t)).toBe(esperado))

  it.each([
    ['Segundo Piso', '2do'], ['piso 2', '2do'], ['Piso 2', '2do'], ['2do', '2do'], ['2do piso', '2do'], ['2', '2do'],
    ['Primer Piso', '1er'], ['1er piso', '1er'], ['1', '1er'],
    ['Tercer Piso', '3ro'], ['3ro', '3ro'], ['Cuarto Piso', '4to'], ['4to piso', '4to'], ['Quinto Piso', '5to'], ['5', '5to'],
    ['Sexto', '6to'], ['Piso 10', '10mo'],
  ])('«%s» es el %s', (t, esperado) => expect(etiqueta(t)).toBe(esperado))

  it('🚨 lo que va tras « - » es el ÁREA: el mismo piso, no uno distinto', () => {
    expect(clave('Cuarto Piso - Quemados')).toBe('4')
    expect(clave('Cuarto Piso - Infectología')).toBe('4')
    expect(clave('Cuarto Piso - Traumatología')).toBe('4')
    expect(clave('Tercer Piso - Cirugía')).toBe('3')
  })

  it('el acento y las mayúsculas no importan', () => {
    expect(clave('SÉPTIMO PISO')).toBe('7')
    expect(clave('Décimo')).toBe('10')
  })

  it('🚨 un número de 3 o más cifras es una CAMA del formulario viejo: va a «Otros», no se adivina por su primer dígito', () => {
    for (const cama of ['154', '303', '101', '609', '6006', '1001']) expect(clave(cama), cama).toBe('otros')
  })

  it('lo que no se reconoce (vacío, basura, texto sin piso) va a «Otros» y no truena', () => {
    for (const raro of ['', '   ', null, undefined, 'Urgencias', 'Piso Planta 1', '!"#$%&/()=?', '99998988988898898988989899898998989899899999999🌙', 'Piso 99'])
      expect(clave(raro), String(raro)).toBe('otros')
  })

  it('el orden de las columnas: PB, luego 1er, 2do… y «Otros» al final', () => {
    const orden = ['Otros', 'Piso 3', 'Planta Baja', 'Segundo Piso', 'Cuarto Piso'].map(normalizarPiso).sort((a, b) => a.orden - b.orden).map(p => p.etiqueta)
    expect(orden).toEqual(['PB', '2do', '3ro', '4to', 'Otros'])
  })
})

describe('servicio de un cobro del Scanner (por su NOMBRE)', () => {
  it.each([
    ['Desayuno', 'desayuno'], ['Desayunito', 'desayuno'], ['Desayuno Personal', 'desayuno'],
    ['Comida', 'comida'], ['Comida Sores', 'comida'], ['Cena', 'cena'], ['Cena Madrugada', 'cena'],
  ])('«%s» → %s', (n, esperado) => expect(servicioDeCompra(n)).toBe(esperado))

  it('un nombre que no se reconoce no se pierde: devuelve null', () => {
    expect(servicioDeCompra('Servicio Especial')).toBeNull()
    expect(servicioDeCompra(null)).toBeNull()
  })
})

describe('armar el detalle', () => {
  const oct = mesCompleto('2026-10')
  const DATOS = {
    charolas: [
      { dia: '2026-10-12', meal: 'desayuno', piso: 'Planta Baja', dieta: 'Dieta normal', n: 3 },
      { dia: '2026-10-12', meal: 'desayuno', piso: 'Piso 2', dieta: 'Dieta normal', n: 2 },
      { dia: '2026-10-12', meal: 'comida', piso: 'Segundo Piso', dieta: 'Dieta blanda', n: 4 },
      { dia: '2026-10-13', meal: 'cena', piso: '303', dieta: 'Dieta normal', n: 1 },
    ],
    cantidad: [
      { dia: '2026-10-12', meal: 'comida', concepto: 'Foráneos', n: 10 },
      { dia: '2026-10-12', meal: 'colacion_matutina', concepto: null, n: 15 },
      { dia: '2026-10-13', meal: 'desayuno', concepto: 'Hermanos', n: 6 },
    ],
    compras: [
      { dia: '2026-10-12', servicio: 'Desayuno', n: 5 },
      { dia: '2026-10-12', servicio: 'Servicio Raro', n: 2 },
    ],
  }
  const est = armarDetalle(DATOS, oct)
  const dia = (n) => est.dias[n - 1]

  it('un bloque por día del mes', () => {
    expect(est.dias).toHaveLength(31)
    expect(est.dias[0].dia).toBe('2026-10-01')
    expect(est.dias[30].dia).toBe('2026-10-31')
  })

  it('las columnas de piso salen de lo que hay (PB, 2do, Otros), dos textos del mismo piso son UNA columna', () => {
    expect(est.pisos.map(p => p.etiqueta)).toEqual(['PB', '2do', 'Otros'])
  })

  it('las dietas salen ordenadas y sin repetir', () => {
    expect(est.dietas).toEqual(['Dieta blanda', 'Dieta normal'])
  })

  it('reparte cada charola en su dieta × servicio × piso', () => {
    expect(dia(12).celdas['Dieta normal'].desayuno).toEqual({ pb: 3, 2: 2 })
    expect(dia(12).celdas['Dieta blanda'].comida).toEqual({ 2: 4 })
    expect(dia(13).celdas['Dieta normal'].cena).toEqual({ otros: 1 })
  })

  it('foráneos, comedor y otras raciones van en renglones SIN piso; las colaciones, aparte', () => {
    expect(est.filasSinPiso.map(f => f.etiqueta)).toEqual(['Vales para foráneos', 'Servicio de Comedor', 'Hermanos'])
    expect(dia(12).sinPiso.foraneos).toEqual({ comida: 10 })
    expect(dia(12).sinPiso.comedor).toEqual({ desayuno: 5 })
    expect(dia(13).sinPiso['c:Hermanos']).toEqual({ desayuno: 6 })
    expect(est.filasColacion.map(f => f.etiqueta)).toEqual(['Colación matutina'])
    expect(dia(12).colac.colacion_matutina).toBe(15)
  })

  it('🚨 un cobro de servicio desconocido NO se pierde: cuenta en el total del día', () => {
    expect(dia(12).otrosComedor).toBe(2)
    expect(est.hayOtrosComedor).toBe(true)
  })

  it('el bloque del MES es la suma de los días', () => {
    expect(est.mes.celdas['Dieta normal'].desayuno).toEqual({ pb: 3, 2: 2 })
    expect(est.mes.colac.colacion_matutina).toBe(15)
    expect(est.mes.otrosComedor).toBe(2)
  })

  it('🚨 el total de cada día es TODO lo que entró: charolas + raciones + cobros (ninguna cifra se pierde ni se cuenta dos veces)', () => {
    expect(totalesDeBloque(dia(12), est).totalDia).toBe((3 + 2 + 4) + (10 + 15) + (5 + 2))   // 41
    expect(totalesDeBloque(dia(13), est).totalDia).toBe(1 + 6)
    expect(totalesDeBloque(dia(14), est).totalDia).toBe(0)
    expect(totalesDeBloque(est.mes, est).totalDia).toBe(41 + 7)
  })

  it('🚨 CUADRA con el Reporte Mensual: por día, el detalle suma lo mismo que cuenta la placa', () => {
    // la placa cuenta, por día: cobros + (una por charola | las raciones de una por cantidad)
    const placa = dietasPorDia({
      compras: DATOS.compras.map(f => ({ dia: f.dia, n: f.n })),
      comandas: [...DATOS.charolas, ...DATOS.cantidad].map(f => ({ dia: f.dia, n: f.n })),
    }, oct)
    est.dias.forEach((d, i) => expect(totalesDeBloque(d, est).totalDia, d.dia).toBe(placa[i]))
  })

  it('los subtotales por servicio y por piso', () => {
    const t = totalesDeBloque(dia(12), est)
    expect(t.porPiso.desayuno).toEqual({ pb: 3, 2: 2, otros: 0 })
    expect(t.totalServicio.desayuno).toBe(3 + 2 + 5)       // charolas + cobros del comedor
    expect(t.totalServicio.comida).toBe(4 + 10)
    expect(t.porDieta['Dieta normal'].desayuno).toBe(5)
  })

  it('con un periodo de UN día (`fechas`) arma solo ese día, no el mes', () => {
    const v = armarDetalle({ charolas: [{ dia: '2026-10-12', meal: 'comida', piso: 'PB', dieta: 'X', n: 2 }, { dia: '2026-10-13', meal: 'comida', piso: 'PB', dieta: 'X', n: 9 }] }, { ...oct, dias: 1, from: '2026-10-12', to: '2026-10-12', fechas: ['2026-10-12'] })
    expect(v.dias.map(d => d.dia)).toEqual(['2026-10-12'])
    expect(totalesDeBloque(v.dias[0], v).totalDia).toBe(2)
  })

  it('🚨 los vales de pacientes se cuentan APARTE como informativo y NO se suman otra vez', () => {
    const v = armarDetalle({ charolas: [
      { dia: '2026-10-05', meal: 'comida', piso: 'PB', dieta: 'A', n: 5, vales: 2 },
      { dia: '2026-10-05', meal: 'comida', piso: '2', dieta: 'B', n: 3, vales: 3 },
      { dia: '2026-10-05', meal: 'cena', piso: 'PB', dieta: 'A', n: 4 },
    ] }, oct)
    const t = totalesDeBloque(v.dias[4], v)
    expect(v.hayVales).toBe(true)
    expect(t.valesPiso.comida).toEqual({ pb: 2, 2: 3 })
    expect(t.totalVales).toEqual({ desayuno: 0, comida: 5, cena: 0 })
    expect(t.totalDia).toBe(5 + 3 + 4)          // los vales ya estaban dentro de las charolas
  })

  it('sin vales no hay renglón informativo, y un conteo de vales mayor que las charolas se acota', () => {
    expect(armarDetalle({ charolas: [{ dia: '2026-10-05', meal: 'comida', piso: 'PB', dieta: 'A', n: 2 }] }, oct).hayVales).toBe(false)
    const v = armarDetalle({ charolas: [{ dia: '2026-10-05', meal: 'comida', piso: 'PB', dieta: 'A', n: 2, vales: 9 }] }, oct)
    expect(totalesDeBloque(v.dias[4], v).totalVales.comida).toBe(2)
  })

  it('un mes sin movimiento da la estructura vacía, sin tronar', () => {
    const v = armarDetalle({}, mesCompleto('2026-02'))
    expect(v.dias).toHaveLength(28)
    expect(v.pisos).toEqual([])
    expect(v.dietas).toEqual([])
    expect(totalesDeBloque(v.mes, v).totalDia).toBe(0)
  })

  it('lo que cae fuera del mes se ignora', () => {
    const v = armarDetalle({ charolas: [{ dia: '2026-09-30', meal: 'comida', piso: 'PB', dieta: 'X', n: 9 }, { dia: '2026-11-01', meal: 'comida', piso: 'PB', dieta: 'X', n: 9 }] }, oct)
    expect(totalesDeBloque(v.mes, v).totalDia).toBe(0)
  })

  it('una charola sin dieta se cuenta como «(sin dieta)» en vez de perderse', () => {
    const v = armarDetalle({ charolas: [{ dia: '2026-10-05', meal: 'cena', piso: 'PB', dieta: null, n: 2 }] }, oct)
    expect(v.dietas).toEqual(['(sin dieta)'])
    expect(totalesDeBloque(v.dias[4], v).totalDia).toBe(2)
  })
})
