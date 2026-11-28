import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/* ─────────────────────────────────────────────────────────────────────────
   EL PERMISO DEL NAVEGADOR PARA EL LECTOR DE HUELLA (29-sep-2026).

   Un `.bat` no se puede ejecutar desde vitest, así que esto NO prueba que
   instale: prueba que no se le caigan las decisiones. Todas se pierden en
   silencio —el instalador seguiría "funcionando"— y se descubrirían con una
   huella que no lee o con el facial sin permiso.
   Ver la skill `biometrico` → Edge y el permiso de red local.
───────────────────────────────────────────────────────────────────────── */

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'latin1')
const BAT = leer('./instalar-permiso-huella.bat')
const PUENTE = leer('../puente-lector/instalar-puente.bat')

const origen = (bat, variable) => bat.match(new RegExp(`set "${variable}=([^"]+)"`))?.[1]
// Cada `reg add` con su posición (/v N) y su valor (/d "..."), en orden
const escrituras = (bat) => [...bat.matchAll(/reg add "([^"]+)"\s*\^?\s*\/v (\d+) \/t REG_SZ \/d "([^"]+)"/g)]
  .map(([, clave, pos, valor]) => ({ clave, pos, valor }))

const CHROME = 'HKLM\\SOFTWARE\\Policies\\Google\\Chrome\\LocalNetworkAccessAllowedForUrls'
const EDGE = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\LocalNetworkAccessAllowedForUrls'

describe('permiso de red local para la huella', () => {
  it('escribe las DOS claves, Chrome y Edge, con producción en la posición 1', () => {
    const w = escrituras(BAT)
    expect(w).toContainEqual({ clave: CHROME, pos: '1', valor: '%ORIGEN_CMS%' })
    expect(w).toContainEqual({ clave: EDGE, pos: '1', valor: '%ORIGEN_CMS%' })
  })

  /* 🚨 LA MÁS CARA. La política es una LISTA y el instalador del facial ya
     escribe la posición 1. Si aquí la posición 1 llevara otra URL, correr los
     dos en la misma laptop le quitaría el permiso al facial. */
  it('la URL de producción es la MISMA que usa el instalador del facial', () => {
    expect(origen(BAT, 'ORIGEN_CMS')).toBe('https://cafeteria.example.com')
    expect(origen(BAT, 'ORIGEN_CMS')).toBe(origen(PUENTE, 'ORIGEN_CMS'))
    for (const { pos, valor } of escrituras(PUENTE)) {
      expect(pos, 'el facial cambió de posición: revisar que no se pisen').toBe('1')
      expect(valor).toBe('%ORIGEN_CMS%')
    }
  })

  /* Una laptop de operación nunca queda autorizada para el sitio de pruebas:
     va en la posición 2 y SOLO dentro del bloque del argumento "pruebas". */
  it('pruebas va en la posición 2 y solo con el argumento "pruebas"', () => {
    const conPruebas = escrituras(BAT).filter(w => w.valor === '%ORIGEN_PRUEBAS%')
    expect(conPruebas.map(w => [w.clave, w.pos])).toEqual([[CHROME, '2'], [EDGE, '2']])
    const bloque = BAT.match(/if \/i "%~1"=="pruebas" \(([\s\S]*?)\r?\n\)/)
    expect(bloque, 'cambió el bloque del argumento pruebas').toBeTruthy()
    expect(bloque[1].match(/%ORIGEN_PRUEBAS%" \/f/g)).toHaveLength(2)
    expect(BAT.slice(0, bloque.index), 'pruebas se escribe fuera de su bloque')
      .not.toMatch(/\/d "%ORIGEN_PRUEBAS%"/)
    expect(origen(BAT, 'ORIGEN_PRUEBAS')).toMatch(/^https:\/\/cms-pruebas-[\w.-]+\.azurewebsites\.net$/)
  })

  // ⛔ El comodín abriría la red local a CUALQUIER sitio que se abra en la laptop
  it('nunca con comodín', () => {
    expect(BAT.match(/\/d "\*"/)).toBe(null)
    expect(origen(BAT, 'ORIGEN_CMS')).not.toMatch(/\*/)
    expect(origen(BAT, 'ORIGEN_PRUEBAS')).not.toMatch(/\*/)
  })

  it('exige administrador antes de intentar escribirla', () => {
    const iAdmin = BAT.indexOf('net session')
    expect(iAdmin).toBeGreaterThan(-1)
    expect(iAdmin).toBeLessThan(BAT.indexOf('reg add'))
  })

  // La consola de Windows no usa UTF-8: un acento se ve roto al diagnosticar
  it('no tiene acentos', () => {
    const acentuadas = BAT.match(/[áéíóúÁÉÍÓÚñÑüÜ¿¡]/g)
    expect(acentuadas, `caracteres que la consola rompe: ${[...new Set(acentuadas || [])].join(' ')}`).toBe(null)
  })

  // Un .bat con saltos de línea de Unix puede ejecutarse mal en cmd
  it('va con saltos de línea de Windows', () => {
    expect(BAT.split('\n').length - 1).toBe(BAT.split('\r\n').length - 1)
  })
})
