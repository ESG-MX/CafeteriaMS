import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   LAS CARGAS MASIVAS LEEN SOLO .xlsx — Y LA PANTALLA LO DICE.

   El botón decía «.xlsx / .csv» y el selector de archivos ofrecía también `.xls`,
   pero el servidor abre todo con `exceljs.xlsx.load`, que solo lee un `.xlsx`: un CSV
   o un `.xls` fallaba al leerlo con un error técnico. Se prueba el filtro y que los
   tres lugares (texto, selector y servidor) digan lo mismo.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { soloXlsx, EXTENSIONES_CARGA, MENSAJE_SOLO_XLSX } = require('./archivosExcel.js')
const { readRows } = require('./excel.js')

const filtrar = (nombre) => {
  let resultado
  soloXlsx({}, { originalname: nombre }, (err, ok) => { resultado = { err, ok } })
  return resultado
}

describe('fileFilter de multer', () => {
  it('acepta .xlsx, sin importar mayúsculas', () => {
    expect(filtrar('empleados.xlsx')).toEqual({ err: null, ok: true })
    expect(filtrar('EMPLEADOS.XLSX')).toEqual({ err: null, ok: true })
  })

  it('rechaza .csv, .xls y lo demás con un 400 que explica cómo resolverlo', () => {
    for (const nombre of ['plantilla_empleados.csv', 'viejo.xls', 'notas.txt', 'sin-extension', 'doble.xlsx.csv']) {
      const { err } = filtrar(nombre)
      expect(err, nombre).toBeInstanceOf(Error)
      expect(err.status, nombre).toBe(400)
      expect(err.message, nombre).toMatch(/\.xlsx/)
      expect(err.message, nombre).toMatch(/Libro de Excel/)
    }
  })

  it('un nombre ausente no rompe el filtro', () => {
    expect(filtrar(undefined).err.status).toBe(400)
  })

  it('la lista de extensiones es solo .xlsx', () => {
    expect(EXTENSIONES_CARGA).toEqual(['.xlsx'])
    // lo que se PERMITE es solo .xlsx; .csv y .xls aparecen únicamente en la salida que se sugiere
    expect(MENSAJE_SOLO_XLSX).toMatch(/^Solo se permiten archivos Excel \(\.xlsx\)\./)
  })
})

describe('un CSV disfrazado de .xlsx tampoco pasa (se revisa el CONTENIDO)', () => {
  it('readRows lo rechaza con 400 y la misma salida', async () => {
    const csv = Buffer.from('Numero,Nombre,Email,Departamento,Puesto\nEMP001,Ana,,,\n')
    await expect(readRows(csv)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Libro de Excel/) })
  })
})

describe('los tres lugares dicen lo mismo', () => {
  const raiz = path.join(__dirname, '../..')
  const leer = (ruta) => fs.readFileSync(path.join(raiz, ruta), 'utf8')

  it('el servidor usa el MISMO filtro en empleados y en el censo', () => {
    for (const f of ['server/routes/employees.js', 'server/routes/patients.js']) {
      const src = leer(f)
      expect(src, f).toMatch(/fileFilter:\s*soloXlsx/)
      expect(src, f).toContain("require('../lib/archivosExcel')")
      expect(src, f).not.toMatch(/\.csv|'\.xls'/)
    }
  })

  it('ningún selector de archivos de las cargas ofrece .csv ni .xls', () => {
    for (const f of ['client/src/pages/Empleados.jsx', 'client/src/pages/empleados/PanelServicios.jsx', 'client/src/pages/Censo.jsx']) {
      const src = leer(f)
      expect(src, f).toMatch(/accept="\.xlsx"/)
      expect(src, f).not.toMatch(/accept="[^"]*\.(csv|xls)\b/)
    }
  })

  it('el botón de empleados ya no promete CSV', () => {
    const src = leer('client/src/pages/Empleados.jsx')
    expect(src).toContain('Subir Archivo (.xlsx)')
    expect(src).not.toMatch(/\.xlsx\s*\/\s*\.csv/)
  })
})
