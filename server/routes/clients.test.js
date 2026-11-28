import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

/* ─────────────────────────────────────────────────────────────────────────
   CONTRATO DEL LISTADO DE EMPRESAS.

   `GET /clients` devuelve SOLO las activas, y el cliente cuenta con eso: seis
   pantallas traían un `.filter(c => c.active)` que nunca quitaba nada, y al
   quitarlos (client/src/hooks/useClients.js) la garantía se quedó de este lado.

   Si alguien borra ese WHERE, el selector de empresas empieza a ofrecer
   unidades dadas de baja —se les podría capturar o facturar— y no fallaría
   ninguna otra prueba: el listado no tiene pruebas de integración.

   ⚠️ `/clients/all` es OTRO listado y sí las trae todas, a propósito: es el
   que alimenta la pantalla de Clientes, donde se reactiva una unidad.
───────────────────────────────────────────────────────────────────────── */

const aquí = dirname(fileURLToPath(import.meta.url))
const leer = (p) => readFileSync(join(aquí, p), 'utf8')

const repo  = leer('../repositories/clients.repo.js')
const route = leer('clients.js')

// El cuerpo de una función del repositorio, hasta la siguiente declaración.
const fn = (src, nombre) => {
  const i = src.indexOf(`const ${nombre} =`)
  return i < 0 ? '' : src.slice(i).split(/\nconst \w+ =/)[0]
}

describe('listado público de empresas', () => {
  const listActive = fn(repo, 'listActive')

  it('existe', () => expect(listActive).not.toBe(''))

  it('devuelve solo las unidades activas', () => {
    expect(listActive).toMatch(/WHERE\s+active\s*=\s*1/i)
  })

  /* El selector muestra el nombre y filtra por tipo; sin `type`, `porTipo` los
     leería a todos como comedor y las pantallas de retail y de hospital
     saldrían vacías. */
  it.each(['id', 'name', 'type'])('incluye la columna %s', (col) => {
    expect(listActive).toMatch(new RegExp(`SELECT[^;]*\\b${col}\\b`, 'i'))
  })
})

describe('listado admin', () => {
  const listAll = fn(repo, 'listAll')

  // El contrapunto: aquí NO debe filtrarse, o no se puede reactivar nada.
  it('trae también las inactivas', () => {
    expect(listAll).not.toMatch(/WHERE\s+active\s*=\s*1/i)
  })

  it('la ruta lo reserva a super_admin', () => {
    expect(route).toMatch(/router\.get\('\/all',\s*auth,\s*adminOnly/)
  })
})

/* 🚨 Si `ticket_template` o `kitchen_print_mode` vuelven al UPDATE de la
   pantalla de Clientes, editar el NOMBRE de una empresa resetea la impresión de
   su cocina en silencio: el formulario de Clientes no los manda, así que
   llegarían como undefined. Se administran en Configuración.
   Ya estuvo a punto de pasar dos veces; el comentario no bastó. */
describe('UPDATE de la pantalla de Clientes', () => {
  const update = fn(repo, 'update')

  it.each(['ticket_template', 'kitchen_print_mode', 'silent_print', 'timezone_offset', 'shows_employee_detail'])(
    'no toca %s (se administra en Configuración)', (col) => {
      expect(update).not.toMatch(new RegExp(`SET[^]*\\b${col}\\s*=`, 'i'))
    })

  it('sí escribe la identidad y los módulos de la unidad', () => {
    for (const col of ['name', 'type', 'comanda_mode', 'manages_diets', 'auto_meal', 'uses_census'])
      expect(update).toMatch(new RegExp(`\\b${col}=\\?`))
  })
})

/* Los ajustes arman el UPDATE con los nombres de columna interpolados, así que
   la lista cerrada es lo único que separa eso de un `SET` elegido por quien
   llame. La prueba fija que el filtro exista y que no se abra sola. */
describe('columnas de ajuste', () => {
  const { COLUMNAS_AJUSTE, updateSettings } = require('../repositories/clients.repo.js')

  it('rechaza una columna fuera de la lista', () => {
    expect(() => updateSettings(1, { name: 'x' })).toThrow(/no permitida/i)
    expect(() => updateSettings(1, { 'id=1; DROP TABLE': 1 })).toThrow(/no permitida/i)
  })

  it('sin columnas no arma SQL', async () => {
    await expect(updateSettings(1, {})).resolves.toBeUndefined()
  })

  it('la lista está congelada', () => {
    expect(Object.isFrozen(COLUMNAS_AJUSTE)).toBe(true)
  })
})

/* ─────────────────────────────────────────────────────────────────────────
   🚨 CONSOLIDACIÓN: *Servicios contratados* pasó a Configuración (sep-2026).

   Es la primera sección que se mueve de `Editar Cliente` a `Configuración`
   (BACKLOG §6.10), y el movimiento tiene UNA promesa: **cambia dónde se edita,
   no quién puede editarlo**. Si los endpoints pierden `adminOnly`, esa promesa
   se rompe en silencio — el ADC alcanza la pantalla y podría contratar
   servicios, que es decidir qué puede cobrar una unidad y cuánto.

   Lo mismo que ya hace `timezone_offset`: vive en Configuración siendo
   exclusivo del operador.
───────────────────────────────────────────────────────────────────────── */
describe('servicios contratados: mover la pantalla no amplía el permiso', () => {
  it('el alta sigue siendo solo del operador', () => {
    expect(route).toMatch(/router\.post\('\/:id\/services',\s*auth,\s*adminOnly/)
  })

  it('la baja sigue siendo solo del operador', () => {
    expect(route).toMatch(/router\.delete\('\/:id\/services\/:sid',\s*auth,\s*adminOnly/)
  })

  /* 🚨 El grupo de consumo viaja por el MISMO MERGE que los límites y
     `requires_access`. Sin el CASE, el toggle de «Solo empleados autorizados» y el
     alta —que no lo conocen— lo borrarían en cada guardado, y la cena de Demo Company D
     volvería a partirse en dos sin que nadie lo note. */
  it('el MERGE conserva el grupo cuando quien llama no lo manda', () => {
    const repo = leer('../repositories/clients.repo.js')
    expect(repo).toMatch(/consumption_group\s*=\s*CASE WHEN s\.set_group = 1\s+THEN s\.consumption_group ELSE t\.consumption_group END/)
    expect(repo).toMatch(/grupo === undefined \? 0 : 1/)
  })

  it('la pantalla manda los límites y requires_access junto con el grupo (el MERGE los reescribe)', () => {
    const src = leer('../../client/src/pages/configuracion/ServiciosContratados.jsx')
    const i = src.indexOf('consumption_group: c.grupo')
    expect(i, 'la pantalla ya no manda el grupo').toBeGreaterThan(0)
    const bloque = src.slice(i - 400, i + 40)
    expect(bloque).toMatch(/daily_limit: s\.daily_limit/)
    expect(bloque).toMatch(/weekly_limit: s\.weekly_limit/)
    expect(bloque).toMatch(/requires_access: s\.requires_access/)
  })

  /* Grupo y hora de inicio se guardan con «Guardar cambios», sin alertas modales:
     un confirm() al soltar el campo salía a media edición. Solo «Quitar» (que
     deja de cobrar un servicio) conserva su confirmación. */
  it('grupo y hora de inicio no usan window.confirm; solo Quitar', () => {
    const src = leer('../../client/src/pages/configuracion/ServiciosContratados.jsx')
    expect(src.match(/\bconfirm\(/g) || []).toHaveLength(1)
    const quitar = src.slice(src.indexOf('const quitar'), src.indexOf('if (contratados === null'))
    expect(quitar).toMatch(/\bconfirm\(/)
  })

  it('el grupo se elige de un menú, no se teclea', () => {
    const src = leer('../../client/src/pages/configuracion/ServiciosContratados.jsx')
    expect(src).toMatch(/<select value=\{grupoEfectivo/)
    expect(src).not.toMatch(/placeholder="—"/)
  })

  /* ⛔ Y no vuelve a vivir en DOS pantallas: tenerlo en las dos es el estado
     del que se sale, no uno al que se pueda regresar sin querer. */
  it('el sub-CRUD ya no está en la pantalla de Clientes', () => {
    const clientes = leer('../../client/src/pages/Clientes.jsx')
    expect(clientes, 'Clientes.jsx volvió a llamar al sub-CRUD de servicios')
      .not.toMatch(/\/clients\/\$\{[^}]+\}\/services/)
  })

  /* El alta de servicios con límites vivía aquí y se retiró: los límites del
     contrato no se aplican (B-06) y el catálogo no muestra horarios. Asignar un
     servicio a una unidad se hace en Administración → Servicios. */
  it('la sección ya no da de alta servicios ni muestra los límites del contrato', () => {
    const src = leer('../../client/src/pages/configuracion/ServiciosContratados.jsx')
    expect(src).not.toMatch(/SearchSelect/)
    expect(src).not.toMatch(/\+ Agregar/)
    // (la nota del día operativo SÍ nombra «Límite/día en Empleados»: es el límite real, por empleado)
    expect(src).not.toMatch(/>\s*Límite\/(día|semana)\s*</)
    expect(src).not.toMatch(/s\.daily_limit \|\| '—'|s\.weekly_limit \|\| '—'/)
    expect(src).not.toMatch(/api\.get\('\/services'\)/)
  })

  it('y sí está en la sección de Configuración', () => {
    const seccion = leer('../../client/src/pages/configuracion/ServiciosContratados.jsx')
    expect(seccion).toMatch(/\/clients\/\$\{clientId\}\/services/)
  })
})

/* El interruptor del detalle por colaborador vive en la pantalla de Consumo (solo afecta a ella) y ya no
   en el modal de Clientes. Si volviera a Clientes, quedaría en DOS lugares y el UPDATE de la identidad
   tendría que volver a escribirlo (o resetearlo en silencio). */
describe('detalle por colaborador: dónde vive el interruptor', () => {
  it('ya no está en la pantalla de Clientes', () => {
    expect(leer('../../client/src/pages/Clientes.jsx')).not.toMatch(/shows_employee_detail/)
  })

  it('está en Consumo, para super_admin y admin_empresa, y por el ajuste de configuración', () => {
    const consumo = leer('../../client/src/pages/Consumo.jsx')
    expect(consumo).toMatch(/session\?\.role === 'super_admin' \|\| session\?\.role === 'admin_empresa'/)
    expect(consumo).toMatch(/\/settings`, \{ shows_employee_detail:/)
  })
})
