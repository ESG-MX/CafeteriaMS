import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

/* ─────────────────────────────────────────────────────────────────────────
   DESCARGA DE ARCHIVOS.

   Estaba copiada en 5 lugares con manejos de error distintos: Ventas no tenía
   catch (la exportación fallaba en silencio) y ninguno mostraba el mensaje del
   backend, porque con responseType 'blob' axios entrega TAMBIÉN el cuerpo del
   error como Blob y `e.response.data.error` queda undefined.

   Por eso el bloque que más importa aquí es el de errores.
───────────────────────────────────────────────────────────────────────── */

vi.mock('../api', () => ({ default: { get: vi.fn() } }))
const api = (await import('../api')).default
const { descargarArchivo } = await import('./descargas')

/* Doble mínimo del DOM. La suite corre con environment 'node' a propósito
   (ver vitest.config.js): meter jsdom por este archivo haría lentas todas las
   demás. La función solo usa createElement y las dos de URL. */
let anchor, revocadas
beforeEach(() => {
  revocadas = []
  anchor = { href: '', download: '', click: vi.fn() }
  global.document = { createElement: vi.fn(() => anchor) }
  global.URL.createObjectURL = vi.fn(() => 'blob:falso')
  global.URL.revokeObjectURL = vi.fn(u => revocadas.push(u))
})
afterEach(() => {
  delete global.document
  vi.restoreAllMocks()
})

const okCon = (blob = new Blob(['x'])) => api.get.mockResolvedValue({ data: blob })
const fallaCon = (data, message = 'Request failed with status code 500') =>
  api.get.mockRejectedValue(Object.assign(new Error(message), { response: { data } }))

describe('descarga exitosa', () => {
  it('pide el archivo como blob y lo baja con su nombre', async () => {
    okCon()
    await descargarArchivo('/patients/template', 'plantilla-censo.xlsx')

    expect(api.get).toHaveBeenCalledWith('/patients/template',
      { params: undefined, responseType: 'blob' })
    expect(anchor.download).toBe('plantilla-censo.xlsx')
    expect(anchor.click).toHaveBeenCalled()
  })

  it('pasa los parámetros de la consulta', async () => {
    okCon()
    await descargarArchivo('/orders/sales/export', 'ventas.xlsx', { params: { from: '2026-07-01' } })
    expect(api.get).toHaveBeenCalledWith('/orders/sales/export',
      { params: { from: '2026-07-01' }, responseType: 'blob' })
  })

  /* El Blob se usa TAL CUAL. Envolverlo en `new Blob([res.data])` —como hacía
     Censo— descarta el tipo MIME del archivo. */
  it('no vuelve a envolver el blob que llega', async () => {
    const blob = new Blob(['x'])
    okCon(blob)
    await descargarArchivo('/x', 'a.xlsx')
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob)
  })

  it('libera el objeto URL para no dejarlo en memoria', async () => {
    okCon()
    await descargarArchivo('/x', 'a.xlsx')
    expect(revocadas).toEqual(['blob:falso'])
  })
})

describe('cuando falla', () => {
  /* 🚨 El corazón del arreglo: con responseType 'blob' el error del servidor
     llega como Blob, no como objeto. Hay que leerlo para sacar el mensaje. */
  it('saca el mensaje real del servidor aunque venga como Blob', async () => {
    fallaCon(new Blob([JSON.stringify({ error: 'Empresa requerida' })]))
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow('Empresa requerida')
  })

  it('si el cuerpo no es JSON, cae al mensaje genérico', async () => {
    fallaCon(new Blob(['<html>502 Bad Gateway</html>']), 'Network Error')
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow('Network Error')
  })

  it('también funciona si el error llegó como objeto normal', async () => {
    fallaCon({ error: 'Sin acceso a este empleado' })
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow('Sin acceso a este empleado')
  })

  it('sin respuesta del servidor usa el mensaje del error', async () => {
    api.get.mockRejectedValue(new Error('Network Error'))
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow('Network Error')
  })

  it('nunca lanza un error sin texto', async () => {
    api.get.mockRejectedValue({})
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow('No se pudo descargar el archivo')
  })

  // Ventas se tragaba las fallas: el spinner paraba y no pasaba nada más
  it('SIEMPRE lanza, para que quien llama pueda avisar', async () => {
    fallaCon(new Blob([JSON.stringify({ error: 'x' })]))
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow()
  })

  it('no deja el objeto URL colgado si el click truena', async () => {
    okCon()
    anchor.click.mockImplementation(() => { throw new Error('boom') })
    await expect(descargarArchivo('/x', 'a.xlsx')).rejects.toThrow()
    expect(revocadas).toEqual(['blob:falso'])
  })
})
