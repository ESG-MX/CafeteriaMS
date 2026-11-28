const express = require('express')
const router  = express.Router()
const { responderError } = require('../lib/errorSeguro')
const bcrypt  = require('bcrypt')
const db      = require('../db')
const { auth, adminOnly } = require('../middleware/auth')
const { logAudit } = require('../lib/audit')
const { tieneEmpresasAsignadas } = require('../lib/permissions')
const repo = require('../repositories/users.repo')
const { normalizarCuenta } = require('../lib/cuentas')
const mfa = require('../services/mfa.service')

/* Choque contra un índice único, por NÚMERO de error de SQL Server (2601 índice,
   2627 restricción). Antes se buscaba 'UQ_users_email' dentro del mensaje: ese
   texto viene LOCALIZADO por el servidor, así que con otro idioma la detección
   se caía en silencio y un correo repetido salía como "el usuario ya existe".
   Aquí solo cubre la carrera entre dos altas simultáneas — el caso normal lo
   atiende avisarCorreoOcupado() con un mensaje que dice de quién es. */
const esDuplicado = (e) => e?.number === 2601 || e?.number === 2627

// Devuelve el error listo si el correo ya es de otra cuenta, o null.
const avisarCorreoOcupado = async (email, exceptoId = 0) => {
  if (!email) return null
  const dueno = await repo.findByEmail(email, exceptoId)
  return dueno ? `Ese correo ya está en uso por la cuenta "${dueno.username}"` : null
}

router.use(auth)

// GET — super_admin ve todos; admin_empresa ve solo los de su empresa.
// Incluye la huella de acceso: es lo que permite revisar quién ya no entra.
router.get('/', async (req, res) => {
  /* La lista de usuarios no se le abre a una cuenta de empresas asignadas: este
     GET no lleva guard de feature y, sin esto, listaría las cuentas (con correo
     y huella de acceso) de la empresa que tenga en el token. */
  if (tieneEmpresasAsignadas(req.user.role))
    return res.status(403).json({ error: 'No tienes acceso a esta sección' })
  try {
    const clientId = req.user.role === 'super_admin' ? null : req.user.client_id
    const users = await repo.list(clientId)
    // Empresas asignadas de las cuentas que las llevan (solo las ve super_admin).
    if (req.user.role !== 'super_admin') return res.json(users)
    const asignadas = await repo.asignacionesDe()
    res.json(users.map(u => tieneEmpresasAsignadas(u.role)
      ? { ...u, client_ids: asignadas.filter(a => a.user_id === u.id).map(a => a.client_id) }
      : u))
  } catch (e) { responderError(res, e) }
})

/* Empresas de una cuenta de empresas asignadas: solo ids, sin duplicados, y TODAS
   deben existir. Un id inventado chocaría con la llave foránea a medio guardado;
   mejor decirlo antes de escribir nada. */
async function empresasValidas(ids) {
  const lista = [...new Set((Array.isArray(ids) ? ids : []).map(Number))]
  if (lista.some(n => !Number.isInteger(n) || n <= 0)) return { error: 'Empresas no válidas' }
  if (!lista.length) return { error: 'Asigna al menos una empresa a este usuario' }
  const placeholders = lista.map(() => '?').join(',')
  const r = await db.getAsync(
    `SELECT COUNT(*) AS n FROM ${db.CLIENTS_TABLE} WHERE id IN (${placeholders})`, lista)
  if ((r?.n ?? 0) !== lista.length) return { error: 'Alguna de las empresas no existe' }
  return { lista }
}

// POST /:id/logout — cierra las sesiones abiertas de un usuario sin tocar su
// contraseña. Para cuando alguien se fue y hay que cortarle el acceso ya.
router.post('/:id/logout', adminOnly, async (req, res) => {
  try {
    const target = await repo.getById(req.params.id)
    if (!target) return res.status(404).json({ error: 'Usuario no encontrado' })
    await repo.cerrarSesiones(target.id)
    logAudit(req, {
      action: 'user.force_logout', entity_type: 'user', entity_id: target.id,
      client_id: target.client_id || null,
      summary: `Cerró las sesiones de "${target.username}"`,
    })
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

/* POST /:id/mfa/reset — la salida para quien perdió el teléfono Y los códigos.
   🚨 Sin esto, activar MFA en la única cuenta que administra usuarios cambia un
   riesgo por otro peor: nadie podría volver a entrar. */
router.post('/:id/mfa/reset', adminOnly, async (req, res) => {
  try {
    const target = await repo.getById(req.params.id)
    if (!target) return res.status(404).json({ error: 'Usuario no encontrado' })
    await mfa.reiniciar(target.id)
    logAudit(req, {
      action: 'user.mfa_reset', entity_type: 'user', entity_id: target.id,
      client_id: target.client_id || null,
      summary: `Reinició el segundo factor de "${target.username}" (deberá volver a enrolarse)`,
    })
    res.json({ ok: true })
  } catch (e) { responderError(res, e) }
})

router.post('/', adminOnly, async (req, res) => {
  const { username, password, role, client_id } = req.body
  if (!username || !password || !role)
    return res.status(400).json({ error: 'Campos requeridos: username, password, role' })
  if (password.length < 8)
    return res.status(400).json({ error: 'La contraseña debe tener al menos 8 caracteres' })
  if (['admin_empresa', 'scanner', 'cocina', 'comandas', 'adc'].includes(role) && !client_id)
    return res.status(400).json({ error: 'Ese rol requiere una empresa asignada' })

  /* Una cuenta de empresas asignadas NO lleva `client_id`: sus empresas viven en
     user_clients. Dejarlo escrito daría dos fuentes de verdad sobre a dónde entra. */
  const varias = tieneEmpresasAsignadas(role)
  let empresas = []
  if (varias) {
    const v = await empresasValidas(req.body.client_ids)
    if (v.error) return res.status(400).json({ error: v.error })
    empresas = v.lista
  }

  let nominal
  try { nominal = normalizarCuenta({ role, ...req.body }) }
  catch (e) { return responderError(res, e, 400) }

  try {
    const ocupado = await avisarCorreoOcupado(nominal.email)
    if (ocupado) return res.status(400).json({ error: ocupado })

    const hashed = await bcrypt.hash(password, 10)
    const r = await db.runAsync(
      'INSERT INTO users (username, password, role, client_id, full_name, email) VALUES (?, ?, ?, ?, ?, ?)',
      [username, hashed, role, varias ? null : (client_id || null), nominal.full_name, nominal.email]
    )
    if (varias) await repo.asignarEmpresas(r.lastID, empresas)
    logAudit(req, { action: 'user.create', entity_type: 'user', entity_id: r.lastID, client_id: client_id || null, summary: `Creó el usuario "${username}" (rol ${role})${nominal.full_name ? ` — ${nominal.full_name}` : ''}` })
    res.json({ id: r.lastID })
  } catch (e) {
    if (esDuplicado(e)) return res.status(400).json({ error: 'Ese usuario o correo ya existe' })
    res.status(400).json({ error: 'No se pudo crear el usuario' })
  }
})

router.put('/:id', adminOnly, async (req, res) => {
  const { username, password, role, client_id, active } = req.body
  try {
    /* 🚨 Única invariante: no quedarse SIN administrador. Se protege al ÚLTIMO
       admin activo, no a la cuenta llamada 'super_admin' — así la genérica se
       puede retirar en cuanto exista una nominal. Renombrar ya no se bloquea:
       eso existía porque la semilla buscaba ese username, y ahora busca el rol. */
    const target = await db.getAsync('SELECT * FROM users WHERE id=?', [req.params.id])
    const pierdeAdmin = target?.role === 'super_admin' && target?.active !== 0 &&
                        (role !== 'super_admin' || (active ?? 1) != 1)
    if (pierdeAdmin && await repo.contarAdmins(req.params.id) === 0) {
      return res.status(403).json({
        error: 'Es el único administrador activo: no se puede desactivar ni cambiar de rol. Crea otro administrador primero.',
      })
    }
    /* ⚠️ Va DESPUÉS del candado de super_admin y ANTES de los dos UPDATE: si un
       campo nominal sale del formulario y no del UPDATE, editar el nombre de
       usuario borraría el de la persona en silencio. Mismo tropiezo que ya
       documentamos en PUT /clients/:id. */
    const nominal = normalizarCuenta({ role, ...req.body })

    const ocupado = await avisarCorreoOcupado(nominal.email, req.params.id)
    if (ocupado) return res.status(400).json({ error: ocupado })

    /* Empresas asignadas. Se valida ANTES de los UPDATE (un rechazo no deja la
       cuenta a medias). Si el campo no viene no se toca; si el rol deja de ser
       de empresas asignadas, se vacía su asignación y recupera `client_id`. */
    const varias = tieneEmpresasAsignadas(role)
    let empresas = null
    if (varias && req.body.client_ids !== undefined) {
      const v = await empresasValidas(req.body.client_ids)
      if (v.error) return res.status(400).json({ error: v.error })
      empresas = v.lista
    } else if (varias && !(await repo.empresasAsignadas(req.params.id)).length) {
      // Pasa de otro rol a este sin indicar empresas: no puede quedar sin ninguna.
      return res.status(400).json({ error: 'Asigna al menos una empresa a este usuario' })
    }
    const clientIdFinal = varias ? null : (client_id || null)

    if (password) {
      /* Reponer la contraseña cierra sus sesiones (token_version+1) y DESBLOQUEA
         la cuenta: es la vía por la que un admin saca a alguien de un bloqueo. */
      const hashed = await bcrypt.hash(password, 10)
      await db.runAsync(
        `UPDATE users SET username=?, password=?, role=?, client_id=?, active=?,
                          full_name=?, email=?,
                          token_version=token_version+1, password_changed_at=GETDATE(),
                          failed_attempts=0, locked_until=NULL
          WHERE id=?`,
        [username, hashed, role, clientIdFinal, active ?? 1,
         nominal.full_name, nominal.email, req.params.id]
      )
    } else {
      await db.runAsync(
        'UPDATE users SET username=?, role=?, client_id=?, active=?, full_name=?, email=? WHERE id=?',
        [username, role, clientIdFinal, active ?? 1,
         nominal.full_name, nominal.email, req.params.id]
      )
    }
    if (!varias) await repo.asignarEmpresas(req.params.id, [])   // ya no es de empresas asignadas
    else if (empresas) await repo.asignarEmpresas(req.params.id, empresas)
    const deactivated = (active ?? 1) == 0 && target?.active !== 0
    const reactivated = (active ?? 1) == 1 && target?.active === 0
    const act  = deactivated ? 'user.deactivate' : reactivated ? 'user.activate' : 'user.update'
    const verb = deactivated ? 'Desactivó'       : reactivated ? 'Reactivó'      : 'Editó'
    logAudit(req, { action: act, entity_type: 'user', entity_id: Number(req.params.id), client_id: (client_id || target?.client_id) || null, summary: `${verb} el usuario "${username || target?.username}"` })
    res.json({ ok: true })
  } catch (e) {
    if (esDuplicado(e)) return res.status(400).json({ error: 'Ese usuario o correo ya existe' })
    responderError(res, e)
  }
})

router.delete('/:id', adminOnly, async (req, res) => {
  try {
  const target = await db.getAsync('SELECT username, role, active, client_id FROM users WHERE id=?', [req.params.id])
  if (!target) return res.status(404).json({ error: 'Usuario no encontrado' })
  // Nadie puede borrar su propia cuenta.
  if (Number(req.params.id) === req.user.id)
    return res.status(403).json({ error: 'No puedes eliminar tu propia cuenta.' })
  /* Ni al último admin activo: sin él nadie puede gestionar usuarios y la única
     salida sería que la semilla de arranque repusiera la cuenta genérica. */
  if (target.role === 'super_admin' && target.active !== 0 &&
      await repo.contarAdmins(req.params.id) === 0)
    return res.status(403).json({ error: 'Es el único administrador activo: crea otro antes de eliminarlo.' })
  // Borrado real (a solicitud). Para solo bloquear acceso, se usa desactivar.
  await db.runAsync('DELETE FROM users WHERE id=?', [req.params.id])
  logAudit(req, { action: 'user.delete', entity_type: 'user', entity_id: Number(req.params.id), client_id: target.client_id || null, summary: `Eliminó el usuario "${target.username}"` })
  res.json({ ok: true })
  } catch (e) {
    // Un usuario con filas que lo referencian (FK) no se puede borrar: 409, no 500 ni un proceso caído.
    if (e?.number === 547) return res.status(409).json({ error: 'No se puede eliminar: el usuario tiene registros asociados. Desactívalo en su lugar.' })
    responderError(res, e)
  }
})

module.exports = router
