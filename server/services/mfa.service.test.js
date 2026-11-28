import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRequire } from 'node:module'

/* vi.mock no intercepta el require() interno en CJS: se espía el repo real.
   Mismo patrón que auth.service.test.js. */
const require = createRequire(import.meta.url)
const repo    = require('../repositories/users.repo.js')
const totp    = require('../lib/totp.js')
const service = require('./mfa.service.js')

const USUARIO = (extra = {}) => ({
  id: 7, username: 'ana', role: 'adc', client_id: 1,
  email: 'ana@cafeteria.example', mfa_enabled: 0, mfa_secret: null,
  mfa_last_step: null, password: 'hash', ...extra,
})

let guardado = null

beforeEach(() => {
  guardado = null
  vi.restoreAllMocks()
  vi.spyOn(repo, 'getById').mockResolvedValue(USUARIO())
  vi.spyOn(repo, 'guardarSecretoMfa').mockImplementation(async (_id, s) => { guardado = s })
  vi.spyOn(repo, 'activarMfa').mockResolvedValue({})
  vi.spyOn(repo, 'apagarMfa').mockResolvedValue({})
  vi.spyOn(repo, 'marcarPasoMfa').mockResolvedValue({})
  vi.spyOn(repo, 'borrarCodigos').mockResolvedValue({})
  vi.spyOn(repo, 'guardarCodigo').mockResolvedValue({})
  vi.spyOn(repo, 'codigosVigentes').mockResolvedValue([])
  vi.spyOn(repo, 'usarCodigo').mockResolvedValue({})
  vi.spyOn(repo, 'contarCodigos').mockResolvedValue(0)
})

describe('enrolamiento', () => {
  it('devuelve secreto, URI y QR en SVG', async () => {
    const r = await service.iniciarEnrolamiento(USUARIO())
    expect(r.secreto).toMatch(/^[A-Z2-7=]+$/)
    expect(r.uri).toMatch(/^otpauth:\/\/totp\//)
    expect(r.qr).toMatch(/^data:image\/svg\+xml;base64,/)
  })

  /* 🚨 La razón de que el enrolamiento tenga DOS pasos: si activar ocurriera
     aquí, cerrar la pestaña antes de escanear dejaría la cuenta exigiendo un
     código que ninguna app puede generar. */
  it('NO activa el MFA todavía', async () => {
    await service.iniciarEnrolamiento(USUARIO())
    expect(repo.guardarSecretoMfa).toHaveBeenCalled()
    expect(repo.activarMfa).not.toHaveBeenCalled()
  })

  // Una terminal compartida no es una persona: no hay a quién pertenezca el factor.
  it('la terminal de cocina tampoco puede enrolarse', async () => {
    await expect(service.iniciarEnrolamiento(USUARIO({ role: 'cocina' })))
      .rejects.toThrow(/terminal compartida/i)
  })

  it('un kiosco no puede enrolarse', async () => {
    await expect(service.iniciarEnrolamiento(USUARIO({ role: 'scanner' })))
      .rejects.toThrow(/terminal compartida/i)
  })

  it('no se re-enrola una cuenta que ya lo tiene activo', async () => {
    await expect(service.iniciarEnrolamiento(USUARIO({ mfa_enabled: 1 })))
      .rejects.toThrow(/ya tiene segundo factor/i)
  })

  it('la etiqueta del QR usa el correo cuando existe', async () => {
    const { uri } = await service.iniciarEnrolamiento(USUARIO())
    expect(uri).toContain(encodeURIComponent('ana@cafeteria.example'))
  })

  it('y el usuario cuando no hay correo', async () => {
    const { uri } = await service.iniciarEnrolamiento(USUARIO({ email: null }))
    expect(uri).toContain('ana')
  })
})

describe('confirmación', () => {
  const conSecreto = async () => {
    await service.iniciarEnrolamiento(USUARIO())
    repo.getById.mockResolvedValue(USUARIO({ mfa_secret: guardado }))
    return guardado
  }

  it('un código válido activa y entrega los códigos de respaldo', async () => {
    const secreto = await conSecreto()
    const codigo = totp.codigoEn(secreto, Math.floor(Date.now() / 1000 / totp.PASO))
    const { codigos } = await service.confirmarEnrolamiento(USUARIO(), codigo)

    expect(repo.activarMfa).toHaveBeenCalledWith(7)
    expect(codigos).toHaveLength(service.CODIGOS_RESPALDO)
  })

  it('un código incorrecto no activa nada', async () => {
    await conSecreto()
    await expect(service.confirmarEnrolamiento(USUARIO(), '000000')).rejects.toThrow(/no coincide/i)
    expect(repo.activarMfa).not.toHaveBeenCalled()
  })

  it('sin enrolamiento en curso no se puede confirmar', async () => {
    repo.getById.mockResolvedValue(USUARIO({ mfa_secret: null }))
    await expect(service.confirmarEnrolamiento(USUARIO(), '123456')).rejects.toThrow(/no hay un enrolamiento/i)
  })

  // Se sella el paso usado desde el primer código, no desde el primer login.
  it('marca el paso consumido al confirmar', async () => {
    const secreto = await conSecreto()
    await service.confirmarEnrolamiento(USUARIO(),
      totp.codigoEn(secreto, Math.floor(Date.now() / 1000 / totp.PASO)))
    expect(repo.marcarPasoMfa).toHaveBeenCalled()
  })
})

describe('verificación en el login', () => {
  const SECRETO = totp.generarSecreto()
  const ahora   = () => Math.floor(Date.now() / 1000 / totp.PASO)
  const user    = (extra) => USUARIO({ mfa_enabled: 1, mfa_secret: SECRETO, ...extra })

  it('acepta el código de la app', async () => {
    const r = await service.verificarSegundoFactor(user(), totp.codigoEn(SECRETO, ahora()))
    expect(r.via).toBe('app')
    expect(repo.marcarPasoMfa).toHaveBeenCalled()
  })

  it('sin código no pasa', async () => {
    await expect(service.verificarSegundoFactor(user(), '')).rejects.toThrow(/falta el código/i)
  })

  it('un código equivocado no pasa', async () => {
    await expect(service.verificarSegundoFactor(user(), '000000')).rejects.toThrow(/incorrecto/i)
  })

  /* 🚨 El mismo código no sirve dos veces: mfa_last_step lo bloquea. Sin esto,
     verlo por encima del hombro alcanza durante su ventana de vida. */
  it('no acepta un código ya usado', async () => {
    const paso = ahora()
    await expect(
      service.verificarSegundoFactor(user({ mfa_last_step: paso }), totp.codigoEn(SECRETO, paso))
    ).rejects.toThrow(/incorrecto/i)
  })

  describe('códigos de respaldo', () => {
    const bcrypt = require('bcrypt')
    let CODIGO, hash

    beforeEach(async () => {
      CODIGO = service.generarCodigoRespaldo()
      hash = await bcrypt.hash(CODIGO, 4)          // 4 rondas: la prueba no mide fuerza
      repo.codigosVigentes.mockResolvedValue([{ id: 3, code_hash: hash }])
      repo.contarCodigos.mockResolvedValue(7)
    })

    it('sirven cuando la app no está a la mano', async () => {
      const r = await service.verificarSegundoFactor(user(), CODIGO)
      expect(r.via).toBe('respaldo')
      expect(repo.usarCodigo).toHaveBeenCalledWith(3)
    })

    it('se consumen: informan cuántos quedan', async () => {
      expect((await service.verificarSegundoFactor(user(), CODIGO)).restantes).toBe(7)
    })

    it('se aceptan en minúsculas (se teclean de un papel)', async () => {
      expect((await service.verificarSegundoFactor(user(), CODIGO.toLowerCase())).via).toBe('respaldo')
    })

    /* Se prueban DESPUÉS del TOTP: si no, un código de la app que además casara
       gastaría un código de un solo uso. */
    it('el código de la app no gasta uno de respaldo', async () => {
      await service.verificarSegundoFactor(user(), totp.codigoEn(SECRETO, ahora()))
      expect(repo.usarCodigo).not.toHaveBeenCalled()
    })
  })
})

describe('códigos de respaldo: forma', () => {
  it('son 8', async () => {
    expect(await service.regenerarCodigosRespaldo(7)).toHaveLength(8)
  })

  it('regenerar invalida los anteriores', async () => {
    await service.regenerarCodigosRespaldo(7)
    expect(repo.borrarCodigos).toHaveBeenCalledWith(7)
  })

  it('se guardan HASHEADOS, nunca en claro', async () => {
    const codigos = await service.regenerarCodigosRespaldo(7)
    const guardados = repo.guardarCodigo.mock.calls.map(c => c[1])
    for (const h of guardados) {
      expect(h).toMatch(/^\$2[aby]\$/)
      expect(codigos).not.toContain(h)
    }
  })

  /* Sin 0/O ni 1/I/L: se teclean a mano desde un papel, y una confusión ahí
     gasta un intento contra el bloqueo por 5 fallos. */
  it('no traen caracteres ambiguos', () => {
    for (let i = 0; i < 200; i++)
      expect(service.generarCodigoRespaldo()).not.toMatch(/[01OIL]/)
  })

  it('no se repiten', () => {
    const s = new Set(Array.from({ length: 200 }, service.generarCodigoRespaldo))
    expect(s.size).toBe(200)
  })
})

describe('desactivar y reiniciar', () => {
  const bcrypt = require('bcrypt')

  it('exige la contraseña propia', async () => {
    const hash = await bcrypt.hash('correcta1', 4)
    repo.getById.mockResolvedValue(USUARIO({ mfa_enabled: 1, password: hash }))
    await expect(service.desactivar(USUARIO(), 'otra')).rejects.toThrow(/contraseña/i)
    expect(repo.apagarMfa).not.toHaveBeenCalled()
  })

  it('con la contraseña correcta lo apaga y borra los códigos', async () => {
    const hash = await bcrypt.hash('correcta1', 4)
    repo.getById.mockResolvedValue(USUARIO({ mfa_enabled: 1, password: hash }))
    await service.desactivar(USUARIO(), 'correcta1')
    expect(repo.apagarMfa).toHaveBeenCalledWith(7)
    expect(repo.borrarCodigos).toHaveBeenCalledWith(7)
  })

  /* 🚨 La salida del admin para quien perdió teléfono Y códigos. Sin ella,
     activar MFA en la cuenta que administra usuarios no tendría vuelta atrás. */
  it('el reinicio del admin no pide contraseña del afectado', async () => {
    await service.reiniciar(7)
    expect(repo.apagarMfa).toHaveBeenCalledWith(7)
    expect(repo.borrarCodigos).toHaveBeenCalledWith(7)
  })
})
