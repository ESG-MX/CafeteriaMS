import { describe, it, expect, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { F as F_CLIENTE, can as canCliente, PERMS as PERMS_CLIENTE, vePreciosEnDual }
  from '../../client/src/context/permissions.js'

/* ─────────────────────────────────────────────────────────────────────────
   PERMISOS

   La matriz ya NO está duplicada: el dato vive en shared/permissions.json y
   lo leen los dos lados. Por eso estas pruebas dejaron de comparar copias y
   ahora verifican tres cosas:

   1. INTEGRIDAD del JSON — que no tenga features inventados ni roles sin
      documentar. Un JSON no lo revisa el compilador; esto hace de linter.
   2. CABLEADO — que cliente y servidor de verdad estén leyendo ese archivo.
   3. SINCRONÍA CON LA BASE — que los roles de la matriz sean exactamente los
      que admite el CHECK de users.role. Es el tercer lugar donde vive la
      lista de roles y el único que no está en JavaScript.

   Más abajo, que `requireFeature` de verdad CIERRE la puerta: el agujero que
   motivó todo esto fue que las rutas solo validaban `auth` + `scopeClient`,
   así que una cuenta de kiosco podía bajar la nómina de su empresa por API.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const { F, PERMS, can, requireFeature, TIPO_CUENTA, esKiosco, esNominal, esDelOperador } = require('./permissions.js')
const permisos = require('../../shared/permissions.json')

const ROLES = Object.keys(PERMS)
const CATALOGO = new Set(Object.values(F))

describe('integridad de shared/permissions.json', () => {
  it('todo feature asignado a un rol existe en el catálogo', () => {
    for (const rol of ROLES)
      for (const f of PERMS[rol])
        expect(CATALOGO.has(f), `rol "${rol}" apunta a un feature inexistente: "${f}"`).toBe(true)
  })

  it('ningún rol repite un feature', () => {
    for (const rol of ROLES)
      expect(new Set(PERMS[rol]).size, `rol "${rol}" tiene features repetidos`).toBe(PERMS[rol].length)
  })

  it('los valores del catálogo son únicos (dos features no comparten string)', () => {
    const valores = Object.values(F)
    expect(new Set(valores).size).toBe(valores.length)
  })

  it('cada rol trae su nota — el POR QUÉ viaja con el dato', () => {
    for (const rol of ROLES)
      expect(permisos.roles[rol].nota?.length, `rol "${rol}" sin nota`).toBeGreaterThan(20)
  })

  it('menus sigue sin dueño (ruta inalcanzable a propósito)', () => {
    for (const rol of ROLES) expect(PERMS[rol]).not.toContain(F.MENUS)
  })
})

/* ── Precios en las unidades duales ───────────────────────────────────────
   `precios_en_dual` decide qué rol VE el precio de las comidas en la pantalla de
   una dual simple (comedor + hospital, formato simple). Es una regla visual, pero
   un rol nuevo que no la declare se vería sin precios en silencio o —peor, si el
   código la tratara al revés— con ellos: por eso es OBLIGATORIA en cada rol.   */
describe('precios en unidades duales', () => {
  it('cada rol declara precios_en_dual como booleano', () => {
    for (const rol of ROLES)
      expect(typeof permisos.roles[rol].precios_en_dual, `rol "${rol}" sin precios_en_dual`).toBe('boolean')
  })

  it('ven precios super_admin, super_consulta, admin_empresa y adc; los demás no', () => {
    const ven = ROLES.filter(r => permisos.roles[r].precios_en_dual).sort()
    expect(ven).toEqual(['adc', 'admin_empresa', 'super_admin', 'super_consulta'])
  })

  it('un rol que no existe NO ve precios (falla cerrado)', () => {
    expect(vePreciosEnDual('auxiliar')).toBe(false)
    expect(vePreciosEnDual(undefined)).toBe(false)
  })

  it('el cliente lee el MISMO dato', () => {
    for (const rol of ROLES)
      expect(vePreciosEnDual(rol), rol).toBe(permisos.roles[rol].precios_en_dual)
  })
})

/* ── Tipo de cuenta ───────────────────────────────────────────────────────
   Decide a qué cuenta se le exige NOMBRE (las nominales) y a cuál correo
   (las del tenant). Un rol sin `tipo` caería en "ni nominal ni kiosco" y se
   colaría sin nombre por la puerta de atrás.                             */
describe('tipo de cuenta', () => {
  const VALIDOS = ['operador', 'cliente', 'kiosco']

  it('cada rol declara un tipo válido', () => {
    for (const rol of ROLES)
      expect(VALIDOS, `rol "${rol}" con tipo "${TIPO_CUENTA[rol]}"`).toContain(TIPO_CUENTA[rol])
  })

  /* 🚨 Un kiosco NO es una persona: si pudiera llevar nombre, el comprobante de
     recepción de charolas atribuiría una entrega a una máquina. */
  it('scanner es kiosco y no es nominal', () => {
    for (const rol of ['scanner', 'cocina']) {
      expect(esKiosco(rol), rol).toBe(true)
      expect(esNominal(rol), rol).toBe(false)
    }
  })

  it('las cuentas de persona sí son nominales', () => {
    for (const rol of ROLES.filter(r => !esKiosco(r))) expect(esNominal(rol)).toBe(true)
  })

  // Solo a estas tiene sentido pedirles correo: son las del tenant M365.
  it('super_admin y adc son del tenant; los roles del cliente no', () => {
    expect(esDelOperador('super_admin')).toBe(true)
    expect(esDelOperador('adc')).toBe(true)
    expect(esDelOperador('admin_empresa')).toBe(false)
    expect(esDelOperador('comandas')).toBe(false)
  })

  // Un rol retirado pero vivo en un token viejo no debe pasar por nominal.
  it('un rol desconocido no es nominal ni kiosco', () => {
    expect(esNominal('rol_retirado')).toBe(false)
    expect(esKiosco('rol_retirado')).toBe(false)
  })
})

describe('cableado: los dos lados leen el mismo archivo', () => {
  it('el catálogo es el mismo objeto de datos', () => {
    expect(F).toEqual(F_CLIENTE)
  })

  it('la matriz es la misma', () => {
    expect(PERMS).toEqual(PERMS_CLIENTE)
  })

  it('can() coincide en ambos lados para toda la matriz', () => {
    for (const rol of ROLES)
      for (const feature of Object.values(F))
        expect(can({ role: rol }, feature), `rol "${rol}" + feature "${feature}"`)
          .toBe(canCliente({ role: rol }, feature))
  })
})

/* ── El tercer lugar donde vive la lista de roles ────────────────────────
   `users.role` tiene un CHECK en la base, escrito DOS veces en db.js (la
   creación de la tabla y la migración que agregó 'adc'/'comandas'). Si se
   agrega un rol a la matriz y no al CHECK, la app deja crear el usuario en
   la UI y la base lo rechaza con un error de constraint — un fallo tardío y
   confuso. Esta prueba lo adelanta al commit.

   Nota: los consumidores de Pick & Go NO entran aquí; viven en la tabla
   `consumers`, con login propio. Por eso la comparación puede ser estricta.
───────────────────────────────────────────────────────────────────────── */
describe('sincronía con el CHECK de users.role', () => {
  const dbSource = readFileSync(new URL('../db.js', import.meta.url), 'utf8')
  const checks = [...dbSource.matchAll(/CHECK\s*\(\s*role\s+IN\s*\(([^)]+)\)/gi)]
    .map(m => m[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')).sort())

  it('db.js declara el CHECK (si no, esta prueba se quedó ciega)', () => {
    expect(checks.length).toBeGreaterThan(0)
  })

  it('todas las declaraciones del CHECK coinciden entre sí', () => {
    for (const c of checks) expect(c).toEqual(checks[0])
  })

  it('el CHECK admite exactamente los roles de la matriz', () => {
    for (const c of checks) expect(c).toEqual([...ROLES].sort())
  })
})

describe('can()', () => {
  /* 🚨 can() recibe req.user, NO el rol. Pasarle el string devolvía false en
     silencio: el ADC veía "sin permiso" en una pantalla que sí le toca. Pasó de
     verdad en PUT /clients/:id/settings; ahora avisa en consola. */
  it('pasarle el ROL en vez del usuario avisa, no niega callado', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(can('adc', F.CONFIGURACION)).toBe(false)
    expect(spy).toHaveBeenCalledOnce()
    spy.mockRestore()
  })

  it('con el usuario completo sí concede', () => {
    expect(can({ role: 'adc' }, F.CONFIGURACION)).toBe(true)
  })

  it('sin usuario o sin rol no concede nada', () => {
    expect(can(null, F.HISTORIAL)).toBe(false)
    expect(can({}, F.HISTORIAL)).toBe(false)
    expect(can({ role: 'inventado' }, F.HISTORIAL)).toBe(false)
  })

  it('un feature fuera del catálogo no se concede a nadie', () => {
    for (const rol of ROLES) expect(can({ role: rol }, 'inventado')).toBe(false)
  })
})

/* ── El agujero concreto que se cerró ────────────────────────────────── */
describe('aislamiento de las cuentas operativas', () => {
  // scanner y adc son cuentas de terminal: contraseña compartida, equipo
  // físicamente accesible en cocina o caja. Son las credenciales más débiles
  // del sistema y no deben poder leer nómina ni plantilla.
  it('scanner NO alcanza historial, reportes, consumo ni empleados', () => {
    for (const f of [F.HISTORIAL, F.REPORTES, F.CONSUMO, F.EMPLEADOS])
      expect(can({ role: 'scanner' }, f)).toBe(false)
  })

  it('comandas (capturista) NO alcanza historial, reportes ni empleados', () => {
    for (const f of [F.HISTORIAL, F.REPORTES, F.EMPLEADOS])
      expect(can({ role: 'comandas' }, f)).toBe(false)
  })

  it('adc SÍ baja reportes e historial — es su trabajo — pero no toca empleados', () => {
    expect(can({ role: 'adc' }, F.REPORTES)).toBe(true)
    expect(can({ role: 'adc' }, F.HISTORIAL)).toBe(true)
    expect(can({ role: 'adc' }, F.EMPLEADOS)).toBe(false)
  })
})

/* ── Dos terminales: cobro (comedor) y cocina (hospital) ──────────────────
   `scanner` ya no hace las dos cosas según el tipo de unidad: son DOS roles. Así
   una unidad dual puede tener una de cada una, y el SERVIDOR —que valida por
   rol— las separa sin una regla más.                                         */
describe('terminal de cobro (scanner) y terminal de cocina (cocina)', () => {
  const pasa = (mw, role) => {
    let ok = false
    const res = { status() { return this }, json() { return this } }
    mw({ user: { role } }, res, () => { ok = true })
    return ok
  }

  it('cada una alcanza lo suyo y NADA de lo de la otra', () => {
    expect(can({ role: 'scanner' }, F.SCANNER)).toBe(true)
    expect(can({ role: 'scanner' }, F.COCINA)).toBe(false)
    expect(can({ role: 'cocina' }, F.COCINA)).toBe(true)
    expect(can({ role: 'cocina' }, F.SCANNER)).toBe(false)
  })

  it('cocina tiene exactamente una pantalla', () => {
    expect(PERMS.cocina).toEqual([F.COCINA])
  })

  it('cocina NO alcanza historial, reportes, consumo, empleados ni historial de comandas', () => {
    for (const f of [F.HISTORIAL, F.REPORTES, F.CONSUMO, F.EMPLEADOS, F.HISTORIAL_COMANDAS])
      expect(can({ role: 'cocina' }, f), f).toBe(false)
  })

  /* 🚨 La separación es del SERVIDOR, no solo de la pantalla: un token de cocina
     no pasa el guard del cobro, y uno de scanner no pasa el de la cocina. */
  it('los guards del servidor las separan', () => {
    const cobro = requireFeature(F.SCANNER)
    const tablero = requireFeature(F.COCINA)
    expect(pasa(cobro, 'scanner')).toBe(true)
    expect(pasa(cobro, 'cocina')).toBe(false)
    expect(pasa(tablero, 'cocina')).toBe(true)
    expect(pasa(tablero, 'scanner')).toBe(false)
  })
})

/* ── Cargo de facturación: lo decide quien factura ────────────────────────
   PUT /comandas/:id/service está guardado con REPORTES. Antes era
   (COMANDAS, COCINA) y lo cambiaban el capturista y el KIOSCO de cocina; como
   es lo que alimenta el reporte de Facturación, un cargo objetado quedaba
   registrado a nombre de una TERMINAL. Con REPORTES el actor es siempre una
   cuenta NOMINAL, así que la bitácora nombra a una persona.

   Si alguien amplía el guard, la pantalla vuelve a ofrecerlo y nada truena.  */
describe('quién asigna el cargo de facturación', () => {
  const asigna = (role) => can({ role }, F.REPORTES)

  it('el kiosco de cocina no lo cambia', () => {
    expect(asigna('scanner')).toBe(false)
  })

  it('el capturista tampoco', () => {
    expect(asigna('comandas')).toBe(false)
  })

  // El gestor del hospital no factura: el catálogo de facturación lo lleva el operador.
  it('el gestor del hospital tampoco', () => {
    expect(asigna('admin_empresa')).toBe(false)
  })

  it('el ADC sí, y es cuenta nominal — por eso la bitácora nombra a alguien', () => {
    expect(asigna('adc')).toBe(true)
    expect(esNominal('adc')).toBe(true)
  })

  it('super_admin sí', () => {
    expect(asigna('super_admin')).toBe(true)
  })
})

describe('requireFeature()', () => {
  // Doble mínimo de req/res/next de Express
  const correr = (mw, role) => {
    const req = { user: role ? { role } : undefined }
    const res = {
      code: null, body: null,
      status(c) { this.code = c; return this },
      json(b) { this.body = b; return this },
    }
    let siguio = false
    mw(req, res, () => { siguio = true })
    return { siguio, code: res.code, body: res.body }
  }

  it('deja pasar a quien tiene el feature', () => {
    expect(correr(requireFeature(F.HISTORIAL), 'adc').siguio).toBe(true)
  })

  it('corta con 403 a quien no lo tiene', () => {
    const r = correr(requireFeature(F.HISTORIAL), 'scanner')
    expect(r.siguio).toBe(false)
    expect(r.code).toBe(403)
    expect(r.body.error).toMatch(/acceso/i)
  })

  it('sin sesión también corta (no asume rol)', () => {
    expect(correr(requireFeature(F.HISTORIAL), null).code).toBe(403)
  })

  it('con varios features basta tener UNO (rutas compartidas)', () => {
    // /comandas la usan Comandas (captura) y Cocina (producción)
    const mw = requireFeature(F.COMANDAS, F.COCINA)
    expect(correr(mw, 'comandas').siguio).toBe(true)   // por COMANDAS
    expect(correr(mw, 'cocina').siguio).toBe(true)     // por COCINA
    // El cobro del comedor ya NO alcanza las comandas: lo separa el servidor.
    expect(correr(mw, 'scanner').siguio).toBe(false)
    /* ⚠️ El ADC pasa desde ago-2026, cuando se le dio 'cocina'. Darle la PANTALLA
       le abre también los ENDPOINTS que Comandas y Cocina comparten: listado del
       día, mark-printed y asignar cargos de facturación. Es lo buscado —es el rol
       de facturación— pero conviene que esté escrito: no fue un efecto colateral. */
    expect(correr(mw, 'adc').siguio).toBe(true)        // por COCINA
    // Un token con un rol que ya no existe en la matriz no alcanza nada.
    expect(correr(mw, 'rol_retirado').siguio).toBe(false)
  })

  /* Los horarios de servicio de un HOSPITAL los define el operador/ADC, no el gestor
     de la unidad (petición de Demo Company C). No confundir con los horarios de
     COMEDOR (`schedules`, /services), que sí define el cliente. */
  it('las ventanas de servicio las configura el ADC, no el admin_empresa', () => {
    const mw = requireFeature(F.CONFIGURACION)
    expect(correr(mw, 'adc').siguio).toBe(true)
    expect(correr(mw, 'super_admin').siguio).toBe(true)
    expect(correr(mw, 'admin_empresa').siguio).toBe(false)
    expect(correr(mw, 'comandas').siguio).toBe(false)
  })

  it('el Scanner alcanza las plantillas biométricas sin tener "empleados"', () => {
    // Excepción real en employees.js: el cobro biométrico necesita ese endpoint
    expect(correr(requireFeature(F.EMPLEADOS, F.SCANNER), 'scanner').siguio).toBe(true)
  })
})
