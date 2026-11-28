// Descarga de archivos generados por el servidor (plantillas y reportes Excel).
// Estaba copiado en 5 lugares con manejos de error distintos: uno se tragaba
// las fallas en silencio y ninguno mostraba el mensaje real del backend.
// Ver CLAUDE.md → Reportes Excel.
import api from '../api'

/* ⚠️ Con responseType 'blob', axios entrega el cuerpo de un ERROR también como
   Blob, así que `e.response.data.error` queda undefined y el mensaje útil del
   servidor se pierde. Aquí se lee el Blob para recuperarlo. */
async function mensajeDeError(e) {
  const data = e?.response?.data
  if (data instanceof Blob) {
    try {
      const { error } = JSON.parse(await data.text())
      if (error) return error
    } catch { /* no era JSON: se usa el genérico */ }
  }
  return data?.error || e?.message || 'No se pudo descargar el archivo'
}

/**
 * Pide un archivo al servidor y lo baja con el nombre indicado.
 * Lanza un Error con el mensaje del backend si algo falla — quien llama decide
 * cómo mostrarlo (toast, banner o alert).
 */
export async function descargarArchivo(url, filename, { params } = {}) {
  let objectUrl
  try {
    const res = await api.get(url, { params, responseType: 'blob' })
    objectUrl = URL.createObjectURL(res.data)
    const a = document.createElement('a')
    a.href = objectUrl
    a.download = filename
    a.click()
    return true
  } catch (e) {
    throw new Error(await mensajeDeError(e))
  } finally {
    // Se libera siempre: si no, el Blob queda en memoria hasta recargar
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}
