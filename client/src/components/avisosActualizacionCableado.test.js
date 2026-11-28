import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   GUARDIA POR TEXTO — los avisos de actualización están conectados.

   Los componentes, el interceptor y el service worker no se pueden ejercitar aquí
   (el `vitest` de este repo corre en `node`, sin React ni DOM), y un aviso
   desconectado no truena en build ni rompe ninguna otra prueba: simplemente no
   sale. La lógica sí tiene pruebas reales (estadoServicio, avisoActualizacion,
   procesosEnCurso y versionSw); esto fija el cableado.
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
// Los comentarios explican el porqué y mencionan los mismos nombres: no cuentan.
const sinComentarios = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')

const layout   = sinComentarios(leer('../layout/AppLayout.jsx'))
const api      = sinComentarios(leer('../api.js'))
const actual   = sinComentarios(leer('../utils/actualizacion.js'))
const avisoAct = sinComentarios(leer('./AvisoActualizacion.jsx'))
const avisoSrv = sinComentarios(leer('./AvisoServicio.jsx'))
const hookSrv  = sinComentarios(leer('../hooks/useEstadoServicio.js'))

describe('los avisos se dibujan', () => {
  it('AppLayout muestra los dos', () => {
    expect(layout).toMatch(/import AvisoActualizacion from/)
    expect(layout).toMatch(/import AvisoServicio from/)
    expect(layout).toMatch(/<AvisoActualizacion\s*\/>/)
    expect(layout).toMatch(/<AvisoServicio\s*\/>/)
  })

  it('van ENTRE la barra superior y el contenido, no dentro de cada pantalla', () => {
    const topbar = layout.indexOf('<Topbar />')
    const main = layout.indexOf('<main')
    expect(layout.indexOf('<AvisoActualizacion />')).toBeGreaterThan(topbar)
    expect(layout.indexOf('<AvisoServicio />')).toBeLessThan(main)
  })
})

describe('el interceptor de api.js avisa sin cambiar el camino del error', () => {
  it('anota el fallo y el éxito', () => {
    expect(api).toMatch(/registrarFallo\(err\)/)
    expect(api).toMatch(/registrarExito\(res\.config\?\.__t0\)/)
  })

  it('el error SIGUE su camino: el aviso solo anota', () => {
    const resp = api.slice(api.indexOf('interceptors.response.use'))
    expect(resp.indexOf('registrarFallo(err)')).toBeGreaterThan(-1)
    expect(resp.indexOf('registrarFallo(err)')).toBeLessThan(resp.indexOf('Promise.reject(err)'))
    // y el cierre de sesión por 401 se conserva
    expect(resp).toMatch(/status === 401/)
  })

  it('cada petición lleva su hora de salida (para ignorar respuestas rezagadas)', () => {
    expect(api).toMatch(/config\.__t0\s*=\s*Date\.now\(\)/)
  })
})

describe('procesos en curso: api.js cuenta lo que no conviene interrumpir', () => {
  it('al salir una petición que modifica datos o descarga, se anota', () => {
    expect(api).toMatch(/if \(cuentaComoProceso\(config\)\) config\.__proc = iniciarProceso\(\)/)
  })

  it('🚨 se cierra en el éxito Y en el error (si no, un fallo dejaría el contador arriba)', () => {
    expect(api).toMatch(/terminarProceso\(res\.config\?\.__proc\)/)
    expect(api).toMatch(/terminarProceso\(err\.config\?\.__proc\)/)
    const resp = api.slice(api.indexOf('interceptors.response.use'))
    expect(resp.indexOf('terminarProceso(err.config?.__proc)')).toBeLessThan(resp.indexOf('Promise.reject(err)'))
  })
})

describe('la actualización respeta lo que está en curso', () => {
  it('🚨 aplicarSiHay no hace el relevo con un proceso en curso (cubre cambio de pantalla, Scanner y botón)', () => {
    const fn = actual.slice(actual.indexOf('export function aplicarSiHay'))
    const guarda = fn.indexOf('hayProcesoEnCurso()')
    expect(guarda).toBeGreaterThan(-1)
    expect(guarda).toBeLessThan(fn.indexOf('postMessage'))
  })

  it('recargarSeguro ESPERA a que no haya proceso en curso antes de recargar', () => {
    const fn = actual.slice(actual.indexOf('export function recargarSeguro'))
    expect(fn).toMatch(/hayProcesoEnCurso\(\)/)
    expect(fn).toMatch(/setInterval\(/)
  })

  it('el relevo del worker recarga por recargarSeguro, no directo', () => {
    const handler = actual.slice(actual.indexOf("addEventListener('controllerchange'"))
    const hasta = handler.indexOf('})')
    expect(handler.slice(0, hasta)).toMatch(/recargarSeguro\(\)/)
    expect(handler.slice(0, hasta)).not.toMatch(/window\.location\.reload/)
  })

  it('el botón se desactiva con un proceso en curso y no actúa si lo hay', () => {
    expect(avisoAct).toMatch(/disabled=\{aplicando \|\| hayProceso\}/)
    expect(avisoAct).toMatch(/if \(aplicando \|\| hayProcesoEnCurso\(\)\) return/)
  })
})

describe('no se avisa de una versión que la página ya tiene', () => {
  it('antes de avisar se compara el sello del worker que espera con el de la página', () => {
    const fn = actual.slice(actual.indexOf('const avisar = async'))
    expect(fn).toMatch(/await selloDelServidor\(\)/)
    expect(fn).toMatch(/esMismaVersion\(sello, VERSION\)/)
    // El caso "ya la tiene" sale ANTES de encender el aviso
    expect(fn.indexOf('esMismaVersion(sello, VERSION)')).toBeLessThan(fn.indexOf('avisoVisible = true'))
  })

  it('si la página ya trae el código nuevo, el relevo NO recarga', () => {
    expect(actual).toMatch(/recargarAlRelevo = false/)
    expect(actual).toMatch(/if \(!recargarAlRelevo\) \{ recargarAlRelevo = true; return \}/)
  })

  it('el banner se apoya en lo que hay que AVISAR, no en que exista un worker esperando', () => {
    expect(actual).toMatch(/export const hayVersionNueva = \(\) => avisoVisible/)
  })
})

describe('se revisa si hay versión nueva al volver', () => {
  it('al volver a ver la pestaña y al volver la conexión', () => {
    expect(actual).toMatch(/addEventListener\('visibilitychange'/)
    expect(actual).toMatch(/visibilityState === 'visible'/)
    expect(actual).toMatch(/addEventListener\('online', revisar\)/)
  })

  it('con un freno, para no revisar a cada cambio de pestaña', () => {
    expect(actual).toMatch(/debeRevisar\(ahora, ultimaRevision\)/)
  })

  it('el temporizador de 30 min se conserva', () => {
    expect(actual).toMatch(/REVISAR_MS = 30 \* 60 \* 1000/)
  })
})

describe('la marca "se actualizó"', () => {
  it('se deja ANTES de recargar, dentro de recargarSeguro', () => {
    const fn = actual.slice(actual.indexOf('export function recargarSeguro'))
    const marca = fn.indexOf('marcarActualizacion(VERSION)')
    const recarga = fn.indexOf('window.location.reload()')
    expect(marca).toBeGreaterThan(-1)
    expect(recarga).toBeGreaterThan(-1)
    expect(marca).toBeLessThan(recarga)
  })

  it('el botón recarga por recargarSeguro: no tiene una recarga propia que se salte la marca ni la espera', () => {
    expect(avisoAct).toMatch(/recargarSeguro/)
    expect(avisoAct).not.toMatch(/window\.location\.reload/)
  })

  it('se TOMA siempre, también en kioscos, para que no quede olvidada', () => {
    expect(avisoAct.indexOf('tomarMarca(VERSION)')).toBeGreaterThan(-1)
    expect(avisoAct.indexOf('tomarMarca(VERSION)')).toBeLessThan(avisoAct.indexOf('esKiosco(session?.role)'))
  })
})

describe('reglas de quién lo ve', () => {
  it('"Hay una versión nueva" NO sale en cuentas de kiosco', () => {
    expect(avisoAct).toMatch(/if \(esKiosco\(session\?\.role\)\) return null/)
  })

  it('"se está actualizando" respeta las pantallas con indicador propio', () => {
    expect(avisoSrv).toMatch(/muestraAvisoServicio\(pathname\)/)
  })
})

describe('son banners, NO modales', () => {
  // components/modalesEsc.test.js exige que todo `fixed inset-0` cierre con Esc: un aviso
  // que tape la pantalla además quitaría de la vista lo que se esté capturando.
  it('ninguno es un modal de pantalla completa', () => {
    expect(avisoAct).not.toMatch(/fixed\s+inset-0/)
    expect(avisoSrv).not.toMatch(/fixed\s+inset-0/)
  })
})

describe('la sonda de recuperación', () => {
  it('usa axios PELADO: el `api` cerraría sesión ante un 401 y avisaría de su propio fallo', () => {
    expect(hookSrv).toMatch(/import axios from 'axios'/)
    expect(hookSrv).not.toMatch(/from '\.\.\/api'/)
  })

  it('solo sondea mientras hay aviso', () => {
    expect(hookSrv).toMatch(/if \(estado === ESTADO\.ok\) return/)
  })
})
