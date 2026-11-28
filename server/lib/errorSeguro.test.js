import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'

/* ─────────────────────────────────────────────────────────────────────────
   QUÉ SE LE DICE AL CLIENTE CUANDO ALGO FALLA, Y QUE UN FALLO NO TIRE EL PROCESO.

   Muchas rutas respondían `{ error: e.message }`: un error del driver de SQL Server
   trae tablas, columnas y restricciones. Y Express 4 no atrapa el rechazo de un handler
   async: sin su propio try/catch, un `DELETE /users/:id` contra una FK dejaba una
   promesa rechazada sin atender y Node (>= 15) terminaba el proceso. Se prueba con un
   Express de verdad en loopback.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const express = require('express')
const { responderError, manejadorErrores, mensajeSeguro, esDeNegocio } = require('./errorSeguro.js')
const { instalar } = require('./asyncErrores.js')

// Un error como el del driver de SQL Server: sin `status`, con detalle interno
const errorSql = () => Object.assign(
  new Error("The DELETE statement conflicted with the REFERENCE constraint \"FK_audit_users\". The conflict occurred in database \"CafeteriaMS\", table \"dbo.audit_log\", column 'user_id'."),
  { code: 'EREQUEST', number: 547 })
const negocio = (status, msg) => Object.assign(new Error(msg), { status })

const resFalso = () => ({
  code: null, body: null,
  status(c) { this.code = c; return this },
  json(b) { this.body = b; return this },
})

describe('mensajeSeguro / responderError', () => {
  it('un error de NEGOCIO (con status) dice su mensaje', () => {
    expect(esDeNegocio(negocio(403, 'x'))).toBe(true)
    expect(mensajeSeguro(negocio(403, 'No tienes acceso'))).toBe('No tienes acceso')
  })

  it('un error de SQL o un TypeError NO sale al cliente', () => {
    expect(mensajeSeguro(errorSql())).not.toMatch(/FK_audit|dbo\.|CafeteriaMS/)
    expect(mensajeSeguro(new TypeError("Cannot read properties of undefined (reading 'x')"))).not.toMatch(/undefined/)
  })

  it('responderError: 500 genérico y el detalle va al registro del servidor', () => {
    const espia = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = resFalso()
    responderError(res, errorSql())
    expect(res.code).toBe(500)
    expect(res.body).toEqual({ error: 'Error interno del servidor' })
    expect(espia).toHaveBeenCalled()
    espia.mockRestore()
  })

  it('en una ruta que contestaba 400 ante fallos al guardar, sigue siendo 400 pero sin el detalle', () => {
    const espia = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = resFalso()
    responderError(res, errorSql(), 400)
    expect(res.code).toBe(400)
    expect(JSON.stringify(res.body)).not.toMatch(/FK_audit|dbo\./)
    espia.mockRestore()
  })

  it('un error de negocio conserva su status, su mensaje y el `extra`', () => {
    const res = resFalso()
    responderError(res, negocio(409, 'Ya existe'), 500, { inactive_id: 7 })
    expect(res.code).toBe(409)
    expect(res.body).toEqual({ error: 'Ya existe', inactive_id: 7 })
  })

  it('el `extra` NO se mezcla en un error que no es de negocio', () => {
    const espia = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = resFalso()
    responderError(res, errorSql(), 500, { inactive_id: 7 })
    expect(res.body).toEqual({ error: 'Error interno del servidor' })
    espia.mockRestore()
  })
})

describe('con un Express de verdad', () => {
  let server, base
  beforeAll(async () => {
    instalar()
    const app = express()
    app.use(express.json({ limit: '1kb' }))
    // El caso real: un handler async SIN try/catch contra una restricción de la base
    app.delete('/usuarios/:id', async () => { throw errorSql() })
    app.get('/rechaza-despues-de-await', async () => { await Promise.resolve(); throw new TypeError('x is not a function') })
    app.get('/sincrono', () => { throw new Error('boom interno') })
    app.get('/negocio', async () => { throw negocio(403, 'Sin acceso a esta empresa') })
    app.get('/origen', (req, res, next) => next(Object.assign(new Error('Origen no permitido'), { status: 403 })))
    // como los que fabrica http-errors dentro de las librerías: status + expose, texto de la librería
    app.get('/otro-4xx', (req, res, next) => next(Object.assign(new Error('detalle interno'), { status: 418, expose: true })))
    app.post('/json', (req, res) => res.json({ ok: true }))
    app.use(manejadorErrores)
    server = http.createServer(app)
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    base = `http://127.0.0.1:${server.address().port}`
  })
  afterAll(() => new Promise((r) => { server.closeAllConnections?.(); server.close(r) }))

  const pedir = async (ruta, opts) => {
    const r = await fetch(base + ruta, opts)
    return { status: r.status, cuerpo: await r.json() }
  }
  const callado = () => vi.spyOn(console, 'error').mockImplementation(() => {})

  it('DELETE async que falla contra la base: 500 genérico, SIN el detalle SQL y el servidor sigue vivo', async () => {
    const e = callado()
    const r = await pedir('/usuarios/5', { method: 'DELETE' })
    expect(r.status).toBe(500)
    expect(r.cuerpo).toEqual({ error: 'Error interno del servidor' })
    // el proceso sigue: la siguiente petición responde
    expect((await pedir('/negocio')).status).toBe(403)
    e.mockRestore()
  })

  it('un rechazo DESPUÉS de un await también llega al manejador (no es una promesa suelta)', async () => {
    const e = callado()
    const r = await pedir('/rechaza-despues-de-await')
    expect(r.status).toBe(500)
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/is not a function/)
    e.mockRestore()
  })

  it('una excepción síncrona no devuelve la pila', async () => {
    const e = callado()
    const r = await pedir('/sincrono')
    expect(r.status).toBe(500)
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/boom|at .*\.js/)
    e.mockRestore()
  })

  it('un error de negocio mantiene su status y mensaje', async () => {
    expect(await pedir('/negocio')).toEqual({ status: 403, cuerpo: { error: 'Sin acceso a esta empresa' } })
  })

  it('un error NUESTRO con status dice su mensaje; uno de librería (expose) no', async () => {
    expect((await pedir('/origen')).cuerpo).toEqual({ error: 'Origen no permitido' })
    const r = await pedir('/otro-4xx')
    expect(r.status).toBe(418)
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/detalle interno/)
  })

  it('un cuerpo que no es JSON: 400 sin el detalle del analizador', async () => {
    const r = await pedir('/json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{no es json' })
    expect(r.status).toBe(400)
    expect(r.cuerpo.error).toMatch(/JSON válido/)
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/Unexpected|position/i)
  })

  it('un cuerpo demasiado grande: 413', async () => {
    const r = await pedir('/json', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(3000) }) })
    expect(r.status).toBe(413)
  })
})

describe('guardias del repositorio', () => {
  const dirRutas = path.join(__dirname, '../routes')
  const archivos = fs.readdirSync(dirRutas).filter((f) => f.endsWith('.js') && !f.endsWith('.test.js'))

  it('ninguna ruta devuelve e.message directo al cliente', () => {
    for (const f of archivos) {
      const src = fs.readFileSync(path.join(dirRutas, f), 'utf8')
      expect(src, f).not.toMatch(/\.json\(\{\s*error:\s*e\??\.message/)
    }
  })

  it('las rutas que responden errores usan responderError', () => {
    for (const f of ['users.js', 'menus.js', 'employees.js', 'schedules.js', 'purchases.js']) {
      expect(fs.readFileSync(path.join(dirRutas, f), 'utf8'), f).toContain("require('../lib/errorSeguro')")
    }
  })

  it('index.js instala el parche async antes de montar rutas y el manejador global DESPUÉS de todas', () => {
    const src = fs.readFileSync(path.join(__dirname, '../index.js'), 'utf8')
    const parche = src.indexOf("require('./lib/asyncErrores').instalar()")
    const primeraRuta = src.indexOf("app.use('/api/auth',")
    const ultimaRuta = src.lastIndexOf("app.use('/api/")
    const manejador = src.indexOf('app.use(manejadorErrores)')
    expect(parche).toBeGreaterThan(-1)
    expect(parche).toBeLessThan(primeraRuta)
    expect(manejador).toBeGreaterThan(ultimaRuta)
    expect(src).toMatch(/unhandledRejection/)
  })

  it('DELETE /users/:id tiene su propio try/catch (y el caso de la FK es un 409)', () => {
    const src = fs.readFileSync(path.join(dirRutas, 'users.js'), 'utf8')
    const bloque = src.slice(src.indexOf("router.delete('/:id'"))
    expect(bloque).toMatch(/try\s*\{/)
    expect(bloque).toMatch(/number === 547/)
    expect(bloque).toMatch(/409/)
  })
})
