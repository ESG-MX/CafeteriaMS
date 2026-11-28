import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const leer = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

/* El panel de huella USB del modal de Empleados está OCULTO (la huella se enrola en el
   Hikvision). Si alguien lo vuelve a dibujar sin pasar por la bandera, reaparece y vuelve
   a intentar conectarse al servicio local del lector. */
describe('modal de Empleados: huella USB oculta', () => {
  const src = leer('./ModalEmpleado.jsx')

  it('la bandera está apagada', () => {
    expect(src).toMatch(/const ENROLAR_HUELLA_USB = false/)
  })

  it('el panel solo se dibuja detrás de la bandera', () => {
    expect(src).toMatch(/\{ENROLAR_HUELLA_USB && \(\s*<FingerprintEnrollPanel/)
    // y no hay otro uso suelto del componente
    expect((src.match(/<FingerprintEnrollPanel/g) || [])).toHaveLength(1)
  })
})
