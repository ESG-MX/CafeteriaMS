import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const {
  normalizarDispositivo, normalizarMinors, normalizarIp, normalizarPuerto,
  paraPantalla, TIPOS,
} = require('./dispositivos.js')

/* ─────────────────────────────────────────────────────────────────────────
   ALTA DEL APARATO DE COBRO.

   Cada regla de aquí es un dato que NO falla donde se escribe: falla a media
   hora de servicio, en la máquina del kiosco, con un mensaje que manda a
   revisar el lector cuando lo que está mal es lo que alguien tecleó.
   Ver COBRO-FACIAL.md → Pero NO va en columnas de `clients`.
───────────────────────────────────────────────────────────────────────── */

const BASE = { ip: '192.168.1.50', usuario: 'admin', clave: 'x' }

describe('la dirección del lector', () => {
  /* 🚨 El puente arma `http://<ip>:<puerto>/ISAPI/...`, así que un esquema
     pegado produce `http://http://...`. Se RECHAZA en vez de limpiarlo: quien
     lo tecleó tiene que saber qué quedó guardado. */
  it('rechaza el esquema en vez de limpiarlo callando', () => {
    expect(() => normalizarIp('http://192.168.1.50')).toThrow(/sin http/)
    expect(() => normalizarIp('https://lector.local')).toThrow(/sin http/)
  })

  it('rechaza rutas y espacios', () => {
    expect(() => normalizarIp('192.168.1.50/ISAPI')).toThrow(/rutas/)
    expect(() => normalizarIp('16.18 .2.193')).toThrow(/espacios/)
  })

  /* El puerto tiene su propio campo; pegado, se guardaría dentro de la IP y la
     URL saldría con dos puertos. */
  it('manda el puerto a su propio campo', () => {
    expect(() => normalizarIp('192.168.1.50:8000')).toThrow(/puerto/)
  })

  it('acepta una IP o un nombre de red, y recorta espacios', () => {
    expect(normalizarIp('  192.168.1.50 ')).toBe('192.168.1.50')
    expect(normalizarIp('lector-comedor')).toBe('lector-comedor')
  })

  it('vacía no pasa', () => {
    expect(() => normalizarIp('')).toThrow(/requerida/)
    expect(() => normalizarIp(undefined)).toThrow(/requerida/)
  })
})

describe('el puerto', () => {
  it('sin valor es 80, que es el del aparato', () => {
    expect(normalizarPuerto('')).toBe(80)
    expect(normalizarPuerto(null)).toBe(80)
  })

  it('fuera de rango o no entero se rechaza', () => {
    for (const malo of [0, -1, 70000, 1.5, 'ochenta'])
      expect(() => normalizarPuerto(malo), String(malo)).toThrow(/entre 1 y 65535/)
  })

  it('acepta texto que sea número, que es como llega del formulario', () => {
    expect(normalizarPuerto('8000')).toBe(8000)
  })
})

describe('qué eventos cuentan como cobro', () => {
  /* 🚨 Vacío es el DEFAULT, no "ninguno": una lista vacía dejaría el aparato
     configurado y sin cobrar nunca — todo se ve bien y nadie sabe por qué. */
  it('vacío cae en rostro, no en ninguno', () => {
    for (const v of ['', null, undefined, '  ']) expect(normalizarMinors(v)).toBe('75')
  })

  it('normaliza espacios y deduplica', () => {
    expect(normalizarMinors(' 75 , 38 ')).toBe('75,38')
    expect(normalizarMinors('75,75,38')).toBe('75,38')
  })

  /* Un `minors` mal tecleado tiene que fallar AQUÍ. Si pasara, el filtro del
     navegador no casaría con nada y la unidad no cobraría, sin error visible. */
  it('lo que no es número no pasa', () => {
    expect(() => normalizarMinors('rostro')).toThrow(/números/)
    expect(() => normalizarMinors('75,huella')).toThrow(/huella/)
  })
})

describe('el aparato completo', () => {
  it('el tipo es un registro, no texto libre', () => {
    expect(TIPOS).toContain('hikvision-isapi')
    expect(() => normalizarDispositivo({ ...BASE, tipo: 'suprema' })).toThrow(/desconocido/)
  })

  it('sin tipo toma el único que existe hoy', () => {
    expect(normalizarDispositivo(BASE).tipo).toBe('hikvision-isapi')
  })

  it('el usuario es obligatorio', () => {
    expect(() => normalizarDispositivo({ ip: '1.2.3.4' })).toThrow(/usuario/)
    expect(() => normalizarDispositivo({ ip: '1.2.3.4', usuario: '   ' })).toThrow(/usuario/)
  })

  /* 🚨 LA REGLA QUE MÁS CARO SALE SI SE PIERDE. Una clave ausente o vacía
     CONSERVA la guardada; no la borra. Es la misma lección de
     `external_employee_id`, y aquí el efecto sería peor: el kiosco deja de
     autenticarse contra el lector y nadie relaciona una cosa con la otra.
     Para quitar el aparato se da de baja, que es un acto explícito. */
  it.each([[undefined], [null], ['']])('una clave %s no la borra: ni siquiera viaja', (clave) => {
    expect(normalizarDispositivo({ ...BASE, clave })).not.toHaveProperty('clave')
  })

  it('una clave con contenido sí se manda, tal cual', () => {
    expect(normalizarDispositivo({ ...BASE, clave: '  con espacios  ' }).clave)
      .toBe('  con espacios  ')
  })
})

describe('lo que ve la pantalla de configuración', () => {
  const fila = { id: 3, tipo: 'hikvision-isapi', ip: '192.168.1.50', puerto: 80,
    usuario: 'admin', clave: 'secreta', minors: '75' }

  /* 🚨 Devolver la contraseña la pondría en cada carga de Configuración. Solo
     el kiosco la recibe, y en memoria. */
  it('NUNCA lleva la contraseña', () => {
    const v = paraPantalla(fila)
    expect(v).not.toHaveProperty('clave')
    expect(JSON.stringify(v)).not.toContain('secreta')
  })

  // Pero hay que poder ver SI está puesta, o nadie sabe si falta capturarla
  it('sí dice si hay una guardada', () => {
    expect(paraPantalla(fila).tiene_clave).toBe(true)
    expect(paraPantalla({ ...fila, clave: null }).tiene_clave).toBe(false)
    expect(paraPantalla({ ...fila, clave: '' }).tiene_clave).toBe(false)
  })

  it('sin aparato no inventa uno', () => {
    expect(paraPantalla(null)).toBe(null)
    expect(paraPantalla(undefined)).toBe(undefined)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   🚨 QUIÉN PUEDE TOCAR EL APARATO — el supuesto en que se apoya el servicio.

   La fila lleva la contraseña del lector, y hoy esa cuenta **administra el
   aparato entero**: enrolar caras, borrarlas y abrir la puerta (decisión 5).
   El guard es el feature `configuracion`, y eso solo es defendible mientras
   ese feature viva exclusivamente en cuentas de OPERADOR.

   Si algún día se le da a un `admin_empresa` —una cuenta del CLIENTE— la
   credencial del lector queda a su alcance y esta decisión hay que rehacerla.
   No truena en build ni se ve en pantalla: por eso la prueba.
───────────────────────────────────────────────────────────────────────── */
describe('quién alcanza la configuración del aparato', () => {
  const permisos = require('../../shared/permissions.json')

  it('el feature `configuracion` solo lo tienen cuentas del operador', () => {
    const ajenos = Object.entries(permisos.roles)
      .filter(([, v]) => (v.features || []).includes('configuracion'))
      .filter(([, v]) => v.tipo !== 'operador')
      .map(([rol]) => rol)

    expect(ajenos, `Estos roles NO son del operador y alcanzarían la credencial del lector: ${ajenos.join(', ')}. ` +
      'Revisa el guard de /cobro/dispositivos antes de dejarlo así.').toEqual([])
  })

  // Si nadie lo tuviera, la pantalla no la podría abrir nadie y el barrido mentiría
  it('y alguien lo tiene, o el barrido se quedó ciego', () => {
    const conFeature = Object.entries(permisos.roles)
      .filter(([, v]) => (v.features || []).includes('configuracion'))
      .map(([rol]) => rol)
    expect(conFeature).toContain('super_admin')
    expect(conFeature.length).toBeGreaterThan(1)
  })
})
