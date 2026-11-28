/* ──────────────────────────────────────────────
   Qué se le dice al cliente cuando algo falla.

   🔒 Muchas rutas respondían `res.status(500).json({ error: e.message })`. Un error
   del driver de SQL Server trae nombres de tablas, columnas, restricciones y a veces
   fragmentos de la consulta; un TypeError, rutas y estructura del código. Todo eso
   salía a cualquier usuario autenticado.

   La regla: un error de NEGOCIO —el que se lanza con `httpError(status, mensaje)` y
   lleva un `status` HTTP— trae un mensaje escrito para la persona y se dice tal cual.
   Todo lo demás (SQL, TypeError, un fallo de red) se REGISTRA completo en el servidor
   y al cliente solo le llega un texto genérico.
────────────────────────────────────────────── */
const GENERICO_500 = 'Error interno del servidor'
const GENERICO_4XX = 'No se pudo completar la operación'

// ¿Lo lanzó nuestro código con un status HTTP (mensaje apto para mostrar)?
const esDeNegocio = (e) => Number.isInteger(e?.status) && e.status >= 400 && e.status <= 599

// El mensaje seguro de un error, para los lugares que lo arman en un texto (filas de una carga masiva…)
function mensajeSeguro(e, porDefecto = GENERICO_4XX) {
  return esDeNegocio(e) && typeof e.message === 'string' && e.message ? e.message : porDefecto
}

/* Responde el error. `estadoPorDefecto` es para lo que NO es de negocio (500 normal; 400 en
   las rutas que históricamente contestaban 400 ante un fallo al guardar). `extra` se mezcla
   en el cuerpo solo si el error es de negocio (p. ej. `inactive_id` de empleados). */
function responderError(res, e, estadoPorDefecto = 500, extra = null) {
  const negocio = esDeNegocio(e)
  const status = negocio ? e.status : estadoPorDefecto
  if (!negocio || status >= 500) console.error('[error]', e)
  const mensaje = negocio ? e.message : (status >= 500 ? GENERICO_500 : GENERICO_4XX)
  res.status(status).json({ error: mensaje, ...(negocio && extra ? extra : {}) })
}

/* Manejador GLOBAL de Express (4 argumentos). Atrapa lo que ninguna ruta atrapó: un
   cuerpo que no es JSON, uno demasiado grande, un archivo rechazado por multer, un
   origen bloqueado por CORS o cualquier excepción. Sin esto, Express respondía con su
   página de error por defecto: con la pila completa si NODE_ENV no es 'production'. */
function manejadorErrores(err, req, res, next) {
  if (res.headersSent) return next(err)

  if (err?.type === 'entity.too.large')
    return res.status(413).json({ error: 'La petición es demasiado grande' })
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && err.status === 400))
    return res.status(400).json({ error: 'El cuerpo de la petición no es un JSON válido' })
  if (err?.name === 'MulterError')
    return res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera el tamaño permitido (10 MB)' : 'Archivo no válido',
    })

  /* Un error NUESTRO con status (`httpError`, el origen bloqueado por CORS…) dice su mensaje:
     lo escribimos para la persona. Los de librerías (body-parser, send…) los hace http-errors
     y traen `expose: true`: su texto es del analizador, no nuestro, y no sale. */
  if (esDeNegocio(err)) {
    if (err.expose === true) return res.status(err.status).json({ error: 'Solicitud no válida' })
    if (err.status >= 500) console.error(`[error] ${req.method} ${req.originalUrl}`, err)
    return res.status(err.status).json({ error: err.message || GENERICO_500 })
  }

  console.error(`[error] ${req.method} ${req.originalUrl}`, err)
  res.status(500).json({ error: GENERICO_500 })
}

module.exports = { responderError, manejadorErrores, mensajeSeguro, esDeNegocio, GENERICO_500 }
