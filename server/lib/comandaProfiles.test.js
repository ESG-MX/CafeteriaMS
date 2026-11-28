import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import datos from '../../shared/comandaProfiles.json'
import { COMANDA_PROFILES, profileOf as profileCliente } from '../../client/src/config/comandaProfiles.js'

/* ─────────────────────────────────────────────────────────────────────────
   PERFILES DE COMANDA.

   Antes eran DOS archivos con los obligatorios copiados a mano, y el del
   servidor pedía por comentario "mantener los mismos keys". Si divergían:
   un campo obligatorio solo en el cliente → el servidor acepta comandas
   incompletas y cocina recibe una solicitud sin consistencia; solo en el
   servidor → el capturista recibe un 400 que no puede explicar.

   Hoy shared/comandaProfiles.json es la fuente única. Estas pruebas verifican
   el CABLEADO (que ambos lados lean de ahí) y la INTEGRIDAD del dato.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { PROFILES, profileOf, CATALOGOS } = require('./comandaProfiles.js')

describe('cableado: los dos lados leen el mismo archivo', () => {
  it('tienen exactamente los mismos perfiles', () => {
    expect(Object.keys(PROFILES).sort()).toEqual(Object.keys(COMANDA_PROFILES).sort())
  })

  /* 🚨 Lo que antes se copiaba a mano: los obligatorios del servidor se
     DERIVAN de los mismos campos que el formulario marca como requeridos. */
  it('los obligatorios del servidor salen de los campos del formulario', () => {
    for (const [modo, perfil] of Object.entries(COMANDA_PROFILES)) {
      const delFormulario = perfil.fields.filter(f => f.required).map(f => f.key).sort()
      expect(PROFILES[modo].required.slice().sort(), `perfil ${modo}`).toEqual(delFormulario)
    }
  })

  it('un modo desconocido cae en simple en AMBOS lados', () => {
    for (const modo of [undefined, null, '', 'no-existe']) {
      expect(profileOf(modo).required).toEqual(PROFILES.simple.required)
      expect(profileCliente(modo)).toBe(COMANDA_PROFILES.simple)
    }
  })
})

describe('integridad del catálogo', () => {
  it('cada campo tiene key y type', () => {
    for (const [modo, p] of Object.entries(datos.profiles))
      for (const f of p.fields) {
        expect(f.key, `${modo}: campo sin key`).toBeTruthy()
        expect(f.type, `${modo}/${f.key}: sin type`).toBeTruthy()
      }
  })

  it('no hay keys repetidas dentro de un perfil', () => {
    for (const [modo, p] of Object.entries(datos.profiles)) {
      const keys = p.fields.map(f => f.key)
      expect(new Set(keys).size, `perfil ${modo} tiene keys repetidas`).toBe(keys.length)
    }
  })

  it('cada perfil tiene al menos un obligatorio', () => {
    for (const [modo, p] of Object.entries(PROFILES))
      expect(p.required.length, `perfil ${modo} sin obligatorios`).toBeGreaterThan(0)
  })

  // Un optionsRef que no existe deja el <select> vacío sin avisar
  it('todo optionsRef apunta a un catálogo real', () => {
    for (const [modo, p] of Object.entries(datos.profiles))
      for (const f of p.fields.filter(f => f.optionsRef))
        expect(datos.catalogos[f.optionsRef], `${modo}/${f.key} → "${f.optionsRef}"`).toBeTruthy()
  })

  it('los catálogos no vienen vacíos', () => {
    for (const [nombre, lista] of Object.entries(CATALOGOS))
      expect(lista.length, `catálogo ${nombre} vacío`).toBeGreaterThan(0)
  })
})

describe('el cliente resuelve los catálogos compartidos', () => {
  /* Las pantallas leen `.options` del campo (Censo, Vales, RevisionCenso), así
     que el envoltorio tiene que convertir optionsRef → options. */
  it('los campos con optionsRef llegan con options resueltas', () => {
    const campo = k => COMANDA_PROFILES.detailed.fields.find(f => f.key === k)
    expect(campo('department').options).toEqual(CATALOGOS.areas)
    expect(campo('consistency').options).toEqual(CATALOGOS.consistencias)
  })

  /* Las options propias del campo se conservan tal cual (no vienen de un
     optionsRef). La lista crece con el cliente —ago-2026 se agregaron licuado,
     batido y fruta con yogurt—, así que se verifica la MECÁNICA, no el largo:
     fijar la lista completa convierte cada alta de concepto en una prueba rota. */
  it('un campo con options propias no se toca', () => {
    const doble = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'double')
    expect(doble.optionsRef).toBeUndefined()
    expect(doble.options.map(o => o.value)).toEqual(
      expect.arrayContaining(['proteina', 'carbohidratos', 'postre', 'fruta']))
    // cada opción es {value, label}, que es lo que la pantalla y el mapeo leen
    for (const o of doble.options) {
      expect(typeof o.value).toBe('string')
      expect(typeof o.label).toBe('string')
    }
  })

  // Las claves alimentan `clients.charge_extras_map`: si se repiten, dos
  // conceptos comparten configuración de cobro sin que nadie lo note.
  it('las opciones de doble porción no tienen claves repetidas', () => {
    const vals = COMANDA_PROFILES.detailed.fields.find(f => f.key === 'double').options.map(o => o.value)
    expect(new Set(vals).size).toBe(vals.length)
  })

  // Censo y comanda tienen que ofrecer las MISMAS áreas
  it('el área del censo sale del mismo catálogo que la comanda', () => {
    expect(CATALOGOS.areas).toContain('UMAE')
    expect(CATALOGOS.areas.length).toBe(8)
  })
})

describe('los formatos actuales no cambiaron', () => {
  it('simple exige cama', () => {
    expect(PROFILES.simple.required).toEqual(['bed'])
  })

  // Demo Company C: los cuatro que el cliente pidió obligatorios
  it('detailed exige paciente, nacimiento, área y consistencia', () => {
    expect(PROFILES.detailed.required.slice().sort())
      .toEqual(['birth_date', 'consistency', 'department', 'patient_name'])
  })

  // La doble ración es opcional: no todos los pacientes la llevan
  it('la doble ración NO es obligatoria', () => {
    expect(PROFILES.detailed.required).not.toContain('double')
  })
})
