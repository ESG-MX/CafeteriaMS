/* ──────────────────────────────────────────────
   Express 4 NO atrapa el rechazo de una promesa: un handler `async` que lanza (o que
   hace `await` de algo que falla) sin su propio try/catch deja una promesa rechazada
   sin atender, y desde Node 15 eso TERMINA EL PROCESO. En una app con un solo proceso
   para todas las empresas, un `DELETE /users/:id` contra una FK era suficiente para
   tirar el servicio a todos.

   Se envuelve la ejecución de cada capa del router: si el handler devuelve una
   promesa, su rechazo va a `next(err)` y de ahí al manejador global. Es lo que hace el
   paquete `express-async-errors`, sin agregar una dependencia (son pocas líneas sobre
   una pieza interna estable de Express 4).
────────────────────────────────────────────── */
const Layer = require('express/lib/router/layer')

let instalado = false

function instalar() {
  if (instalado) return
  instalado = true
  Layer.prototype.handle_request = function handleRequest(req, res, next) {
    const fn = this.handle
    if (fn.length > 3) return next()                 // los manejadores de error no se envuelven
    try {
      const r = fn(req, res, next)
      if (r && typeof r.then === 'function') r.then(undefined, next)
    } catch (err) { next(err) }
  }
}

module.exports = { instalar }
