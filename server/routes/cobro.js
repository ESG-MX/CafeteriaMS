// ─────────────────────────────────────────────────────────────────────────
// ROUTE de cobro del comedor — capa HTTP delgada.
// Las reglas viven en services/cobro.service.js y el SQL en
// repositories/cobro.repo.js.
//
// El módulo se llamaba /api/rfid (routes/rfid.js). El RFID físico se retiró;
// hacia el front la pantalla sigue llamándose "Scanner" porque su URL está fija
// en los kioscos. Métodos vigentes: employee_number y biometric.
// ─────────────────────────────────────────────────────────────────────────
const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const { broadcast } = require('../ws')
const { auth } = require('../middleware/auth')
const { F, requireFeature } = require('../lib/permissions')
const service = require('../services/cobro.service')
const { reportar } = require('../lib/versiones')
const { logAudit } = require('../lib/audit')

router.use(auth) // Requiere sesión activa — el operador siempre está logueado

const fail = (res, e) => responderError(res, e)

/* Alcance de empresa: scanner y admin_empresa solo operan en la suya.
   Se queda en el route porque depende de req.user, no del dominio. */
const fueraDeAlcance = (req, clientId) =>
  req.user.role !== 'super_admin' && req.user.client_id !== Number(clientId)

router.post('/scan', requireFeature(F.SCANNER), async (req, res) => {
  const { client_id } = req.body

  // Va antes del 403: sin empresa el mensaje correcto es "falta el dato", no
  // "no tienes acceso". El servicio lo revalida por su cuenta.
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })

  if (fueraDeAlcance(req, client_id))
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' })

  try {
    const result = await service.scan(req.body)
    /* El efecto externo vive aquí para que el servicio sea probable sin sockets.
       ⚠️ Un cobro repetido NO se anuncia: el dashboard lo mostraría como si
       alguien acabara de comer otra vez. Ya se anunció la primera. */
    if (result.status === 'approved' && !result.duplicada)
      broadcast({ type: 'purchase', data: result })
    res.json(result)
  } catch (e) { fail(res, e) }
})

/* Cobro que la terminal capturó SIN enlace y ahora sincroniza.

   🚨 Es una RUTA aparte, no una bandera en el cuerpo de /scan. Lo diferido
   trae dos capacidades que el cobro en vivo no debe tener nunca: fechar la
   fila hacia atrás —con el riesgo de caer en un mes ya facturado— y registrar
   por encima del límite. Con una bandera, un cuerpo malformado o un descuido
   las alcanzaba desde el camino normal; con dos rutas, no existen ahí.

   ⚠️ NO es un límite de seguridad: la cola corre en el kiosco con la sesión
   del kiosco, así que las mismas credenciales llegan a las dos. Lo que gana es
   que la capacidad viva en un solo lugar, nombrado y auditable. */
router.post('/sync', requireFeature(F.SCANNER), async (req, res) => {
  const { client_id } = req.body
  if (!client_id) return res.status(400).json({ error: 'Empresa requerida' })
  if (fueraDeAlcance(req, client_id))
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' })

  try {
    const result = await service.scan(req.body, { diferido: true })
    // Un cobro de hace horas igual actualiza los tableros; el repetido no.
    if (result.status === 'approved' && !result.duplicada)
      broadcast({ type: 'purchase', data: result })
    res.json(result)
  } catch (e) { fail(res, e) }
})

/* Copia de solo lectura para operar sin red. Mismo alcance que el cobro: una
   terminal solo puede bajar la de SU empresa. */
router.get('/copia', requireFeature(F.SCANNER), async (req, res) => {
  const clientId = req.user.role === 'super_admin'
    ? Number(req.query.client_id) || null
    : req.user.client_id
  if (!clientId) return res.status(400).json({ error: 'Empresa requerida' })
  if (req.user.role !== 'super_admin' && req.user.client_id !== clientId)
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' })

  /* La terminal dice en qué versión está al pedir su copia. Va aquí y no en un
     endpoint propio: esta petición ya ocurre cada 30 min, así que es gratis.
     Solo avisa en el log — el worker se actualiza solo; esto es para poder
     VERLO sin ir a la máquina. */
  const atrasada = reportar(req.headers['x-cms-version'], clientId)

  try {
    res.json({ ...(await service.copiaLocal(clientId)), version_vigente: atrasada || undefined })
  } catch (e) { fail(res, e) }
})

/* El aparato de cobro CON su contraseña, para que el kiosco configure el puente
   local. Mismo alcance que la copia: solo la terminal de esa empresa.
   🚨 Va en un endpoint aparte, y no dentro de `/copia`, porque la copia se
   GUARDA en localStorage y esto no debe guardarse: hoy la credencial del lector
   es la cuenta admin del aparato. Aquí se pide al abrir la pantalla y vive en
   memoria mientras la pestaña está abierta.
   ⚠️ 204 cuando la unidad no tiene aparato dado de alta: no es un error —es uno
   de los estados que el Scanner tiene que distinguir— y un 404 se leería en el
   cliente como un fallo de red.
   🚨 `no-store` (23-sep-2026): sin él, el navegador guardaba esta respuesta —la
   que trae la contraseña— en su caché HTTP, que vive EN DISCO dentro del perfil
   de Windows, y la revalidaba con 304. Sobrevivía a cerrar el navegador y a
   reiniciar la laptop, y se podía sacar sin sesión de CafeteriaMS copiando el perfil:
   lo contrario de "la contraseña NO toca el disco del kiosco". Va ANTES de
   cualquier respuesta. `routes/cobro.test.js` falla si se pierde. */
router.get('/dispositivo', requireFeature(F.SCANNER), async (req, res) => {
  res.set('Cache-Control', 'no-store')
  const clientId = req.user.role === 'super_admin'
    ? Number(req.query.client_id) || null
    : req.user.client_id
  if (!clientId) return res.status(400).json({ error: 'Empresa requerida' })
  if (req.user.role !== 'super_admin' && req.user.client_id !== clientId)
    return res.status(403).json({ error: 'No tienes acceso a esta empresa' })

  try {
    const d = await service.dispositivoDe(clientId)
    if (!d) return res.status(204).end()
    res.json(d)
  } catch (e) { fail(res, e) }
})

/* ── ALTA DEL APARATO — la pantalla de Configuración ───────────────────────
   Hermanas del `GET /dispositivo` de arriba, pero con otro propósito y otro
   guard: aquél entrega la CLAVE al kiosco; estas administran la fila y no la
   devuelven nunca. Por eso el plural.
   🚨 Todo se audita. Hasta hoy el aparato se daba de alta con un UPDATE
   directo a la base: sin quién, sin cuándo y sin rastro — el mismo hueco que
   ya tiene `external_employee_id`. Ver COBRO-FACIAL.md → La correspondencia CafeteriaMS. */
const unidadDe = (req) => req.user.role === 'super_admin'
  ? Number(req.query.client_id) || Number(req.body?.client_id) || null
  : req.user.client_id

router.get('/dispositivos', requireFeature(F.CONFIGURACION), async (req, res) => {
  try {
    res.json(await service.dispositivoParaPantalla(unidadDe(req), req.user))
  } catch (e) { fail(res, e) }
})

router.put('/dispositivos', requireFeature(F.CONFIGURACION), async (req, res) => {
  const clientId = unidadDe(req)
  try {
    const d = await service.guardarDispositivo(clientId, req.body, req.user)
    /* ⛔ El resumen NO menciona la contraseña, ni si venía en la petición: la
       bitácora la leen más ojos que la pantalla. Se registra QUÉ aparato quedó
       configurado, que es lo que responde "¿desde cuándo apunta a esa IP?". */
    logAudit(req, {
      action: 'device.set', entity_type: 'client_device', entity_id: d?.id,
      client_id: clientId,
      summary: `Configuró el lector ${d?.tipo} en ${d?.ip}:${d?.puerto} (usuario ${d?.usuario}, eventos ${d?.minors})`,
    })
    res.json(d)
  } catch (e) { fail(res, e) }
})

router.delete('/dispositivos/:id', requireFeature(F.CONFIGURACION), async (req, res) => {
  const clientId = unidadDe(req)
  try {
    await service.bajaDispositivo(clientId, req.params.id, req.user)
    logAudit(req, {
      action: 'device.remove', entity_type: 'client_device',
      entity_id: Number(req.params.id), client_id: clientId,
      summary: 'Dio de baja el lector de la unidad',
    })
    res.json({ ok: true })
  } catch (e) { fail(res, e) }
})

module.exports = router
