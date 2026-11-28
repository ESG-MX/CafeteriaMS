import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

/* ─────────────────────────────────────────────────────────────────────────
   EMPRESAS / UNIDADES.

   Dos cosas se defienden aquí, y las dos fallan en silencio:

   1. QUIÉN puede tocar cada ajuste. El bloque de permiso estaba copiado en
      cada campo del PUT /settings; un olvido no se ve en pantalla, solo deja
      el campo abierto a quien no debía.
   2. QUÉ columnas escribe la pantalla de Clientes. Si `ticket_template` vuelve
      a ese UPDATE, editar el nombre de una empresa resetea la impresión de su
      cocina — el formulario no lo manda, así que llega undefined.

   ⚠️ El servidor es CommonJS y `vi.mock` NO intercepta sus require() internos.
   Se carga repo y servicio con createRequire y se espían los métodos del repo.
───────────────────────────────────────────────────────────────────────── */

const require = createRequire(import.meta.url)
const repo = require('../repositories/clients.repo')
const service = require('./clients.service.js')
const { tipoDe, exigirTipo, banderasDe, columnasDe, exigirPermiso, mapaLimpio, areasLimpias } = service

const ADMIN   = { role: 'super_admin', client_id: null }
const ADC     = { role: 'adc',           client_id: 7 }
const GESTOR  = { role: 'admin_empresa', client_id: 7 }
const KIOSCO  = { role: 'scanner',       client_id: 7 }

describe('tipo de unidad', () => {
  it.each(['comedor', 'hospital', 'retail'])('acepta %s', (t) => expect(tipoDe(t)).toBe(t))

  // Un tipo inventado no debe crear una unidad sin módulos: cae en comedor.
  it.each([['', 'comedor'], [undefined, 'comedor'], ['clinica', 'comedor']])(
    '%s cae en comedor', (v, esperado) => expect(tipoDe(v)).toBe(esperado))
})

/* ── UNIDAD CON VARIOS MÓDULOS ────────────────────────────────────────────
   `clients.type` es un conjunto: 'comedor,hospital' es UNA unidad que cobra
   comidas a su plantilla Y lleva comandas de pacientes (Demo Company E). El texto se
   guarda SIEMPRE igual, sea cual sea el orden en que se escribió.           */
describe('tipo de unidad con varios módulos', () => {
  it.each([
    ['comedor,hospital', 'comedor,hospital'],
    ['hospital,comedor', 'comedor,hospital'],            // el orden no importa
    [' Hospital , COMEDOR ', 'comedor,hospital'],
    [['hospital', 'comedor'], 'comedor,hospital'],
    ['HOSPITAL', 'hospital'],                            // antes caía en comedor EN SILENCIO
  ])('tipoDe(%j) → %j', (v, esperado) => expect(tipoDe(v)).toBe(esperado))

  // Ningún tipo válido puede pasar de lo que cabe en la columna (NVARCHAR(20)).
  it('las combinaciones guardables caben en clients.type', () => {
    expect(tipoDe('comedor,hospital').length).toBeLessThanOrEqual(20)
  })

  /* 🚨 Retail va solo: Pick & Go filtra clients.type='retail' con IGUALDAD, y
     'comedor,retail' dejaría a esa unidad fuera de su catálogo en silencio. */
  describe('exigirTipo: lo inválido se rechaza, no se convierte en comedor', () => {
    it.each([[undefined], [null], ['']])('un valor ausente (%j) no se rechaza: tipoDe pone el default', (v) => {
      expect(() => exigirTipo(v)).not.toThrow()
    })

    it.each([['comedor'], ['hospital'], ['retail'], ['comedor,hospital'], ['hospital,comedor']])(
      '%s es válido', (v) => expect(() => exigirTipo(v)).not.toThrow())

    it.each([['retail,hospital'], ['comedor,retail'], ['clinica'], ['hospital,inventado']])(
      '%s se rechaza con 400', (v) => {
        expect(() => exigirTipo(v)).toThrow(expect.objectContaining({ status: 400 }))
      })
  })

  describe('crear y editar guardan el texto canónico', () => {
    beforeEach(() => {
      vi.restoreAllMocks()
      vi.spyOn(repo, 'insert').mockResolvedValue({ lastID: 9 })
      vi.spyOn(repo, 'ensureDefaultScanMethod').mockResolvedValue()
      vi.spyOn(repo, 'update').mockResolvedValue()
    })

    it('crear: la combinación se guarda ordenada', async () => {
      await service.create({ name: 'Hospital Demo Company E', type: 'hospital,comedor' })
      expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ type: 'comedor,hospital' }))
    })

    it('editar: la combinación se guarda ordenada', async () => {
      await service.update(19, { name: 'Demo Company E', type: 'hospital,comedor' })
      expect(repo.update).toHaveBeenCalledWith(19, expect.objectContaining({ type: 'comedor,hospital' }))
    })

    it('crear sin tipo sigue creando una unidad de comedor', async () => {
      await service.create({ name: 'Nueva' })
      expect(repo.insert).toHaveBeenCalledWith(expect.objectContaining({ type: 'comedor' }))
    })

    it('un tipo inválido se rechaza y NO escribe nada', async () => {
      await expect(service.create({ name: 'X', type: 'retail,hospital' })).rejects.toMatchObject({ status: 400 })
      await expect(service.update(19, { name: 'X', type: 'retail,hospital' })).rejects.toMatchObject({ status: 400 })
      expect(repo.insert).not.toHaveBeenCalled()
      expect(repo.update).not.toHaveBeenCalled()
    })
  })

  // La lista de tipos vive SOLO en shared/modulos.json; si reaparece aquí, son
  // dos autoridades y la segunda no truena cuando se agrega un módulo.
  it('el servicio no guarda su propia lista de tipos', () => {
    const fuente = readFileSync(new URL('./clients.service.js', import.meta.url), 'utf8')
    expect(fuente).not.toMatch(/const TIPOS\s*=/)
  })
})

/* Las banderas son de hospital. Si sobrevivieran a un cambio de tipo, el gestor
   de una unidad que pasó a comedor seguiría viendo censo y comandas. */
describe('banderas de hospital', () => {
  const TODAS = { manages_diets: 1, auto_meal: 1, uses_census: 1 }

  it('se conservan en hospital', () => {
    expect(banderasDe(TODAS, 'hospital')).toMatchObject(TODAS)
  })

  it.each(['comedor', 'retail'])('se apagan solas en %s', (tipo) => {
    expect(banderasDe(TODAS, tipo)).toMatchObject({ manages_diets: 0, auto_meal: 0, uses_census: 0 })
  })

  it('el modo de comanda solo admite los dos formatos conocidos', () => {
    expect(banderasDe({ comanda_mode: 'detailed' }, 'hospital').comanda_mode).toBe('detailed')
    expect(banderasDe({ comanda_mode: 'inventado' }, 'hospital').comanda_mode).toBe('simple')
    expect(banderasDe({}, 'hospital').comanda_mode).toBe('simple')
  })
})

/* En una unidad dual conviven las banderas de hospital (censo, dietas, horario). La de comedor
   (consumo por colaborador) ya no pasa por aquí: es un ajuste del operador en la pantalla de Consumo. */
describe('banderas en una unidad dual', () => {
  const TODAS = { manages_diets: 1, auto_meal: 1, uses_census: 1 }

  it('conserva las de hospital', () => {
    expect(banderasDe(TODAS, 'comedor,hospital')).toMatchObject(TODAS)
  })

  it('con solo comedor apaga las de hospital', () => {
    expect(banderasDe(TODAS, 'comedor')).toMatchObject({ manages_diets: 0, auto_meal: 0, uses_census: 0 })
  })

  it('🚨 banderasDe ya NO escribe shows_employee_detail: editar la identidad no debe tocarla', () => {
    expect(banderasDe({ ...TODAS, shows_employee_detail: 1 }, 'comedor')).not.toHaveProperty('shows_employee_detail')
  })

  // Quitarle un módulo a una unidad dual apaga las banderas de ese módulo.
  it('al dejar de ser dual, las banderas del módulo perdido se apagan', () => {
    expect(banderasDe(TODAS, 'comedor')).toMatchObject({ uses_census: 0 })
  })
})

/* ── LA MATRIZ DE PERMISOS ────────────────────────────────────────────────
   `operador` = solo el operador · `configuracion` = feature + ser de esa unidad
   `propia` = el operador o el admin de esa unidad                               */
describe('quién puede tocar cada ajuste', () => {
  const puede = (user, campo, id = 7) => {
    try { exigirPermiso(user, campo, id); return true } catch { return false }
  }

  /* Solo la zona horaria: mueve el corte del día y con él el periodo que se
     factura. Todo lo demás de Configuración lo opera el ADC. */
  it.each(['timezone_offset', 'operating_day_start'])('%s es exclusivo del operador', (campo) => {
    expect(puede(ADMIN, campo)).toBe(true)
    expect(puede(ADC, campo)).toBe(false)
    expect(puede(GESTOR, campo)).toBe(false)
  })

  /* El detalle por colaborador lo cambia el operador o el admin de esa unidad; el ADC y los kioscos no. */
  it('shows_employee_detail: el operador y el admin de la unidad sí; el ADC no', () => {
    expect(puede(ADMIN, 'shows_employee_detail')).toBe(true)
    expect(puede(GESTOR, 'shows_employee_detail')).toBe(true)
    expect(puede(ADC, 'shows_employee_detail')).toBe(false)
    expect(puede(KIOSCO, 'shows_employee_detail')).toBe(false)
  })

  it.each(['cocina', 'report_brand', 'week_mode', 'billing', 'print_ticket', 'silent_print'])(
    '%s lo lleva quien factura', (campo) => {
    expect(puede(ADMIN, campo)).toBe(true)
    expect(puede(ADC, campo)).toBe(true)
    // El gestor del hospital NO configura su propia facturación ni su impresión
    expect(puede(GESTOR, campo)).toBe(false)
    expect(puede(KIOSCO, campo)).toBe(false)
  })

  // 🚨 Tener el feature no basta: un ADC no configura una unidad ajena.
  it('el feature no alcanza para una unidad que no es suya', () => {
    expect(puede(ADC, 'billing', 99)).toBe(false)
    expect(puede(ADMIN, 'billing', 99)).toBe(true)
  })

  it('la hora de cierre la pone el operador o el admin de la tiendita', () => {
    expect(puede(ADMIN, 'close_time')).toBe(true)
    expect(puede(GESTOR, 'close_time')).toBe(true)
    expect(puede(GESTOR, 'close_time', 99)).toBe(false)
  })

  // 🔒 'propia' es "el operador o el ADMIN de la unidad", no "cualquier sesión de la unidad":
  // un kiosco o un capturista movía la hora de cierre y dejaba sin ventas a la tiendita.
  it('la hora de cierre NO la mueve un kiosco ni el ADC de la unidad', () => {
    expect(puede(KIOSCO, 'close_time')).toBe(false)
    expect(puede({ ...KIOSCO, role: 'comandas' }, 'close_time')).toBe(false)
    expect(puede({ ...KIOSCO, role: 'cocina' }, 'close_time')).toBe(false)
    expect(puede(ADC, 'close_time')).toBe(false)
  })

  it('el mensaje distingue el permiso del alcance', () => {
    expect(() => exigirPermiso(GESTOR, 'billing', 7)).toThrow(/permiso.*facturación/i)
    expect(() => exigirPermiso(ADC, 'billing', 99)).toThrow(/acceso a esta empresa/i)
    expect(() => exigirPermiso(ADC, 'timezone_offset', 7)).toThrow(/restringida al operador/i)
  })

  it('todos los ajustes tienen regla (ninguno queda sin dueño)', () => {
    for (const [campo, regla] of Object.entries(service.AJUSTES)) {
      expect(['operador', 'configuracion', 'propia'], campo).toContain(regla.alcance)
      if (regla.alcance === 'configuracion') expect(regla.negado, campo).toBeTruthy()
    }
  })
})

describe('saneo de los ajustes', () => {
  it('la hora de cierre exige HH:MM válido', () => {
    expect(columnasDe('close_time', '22:00')).toEqual({ close_time: '22:00' })
    for (const mala of ['24:00', '9:00', '22:60', 'noche', '', '22-00'])
      expect(() => columnasDe('close_time', mala), mala).toThrow(/HH:MM/)
  })

  it('el modo de impresión y el formato de ticket solo admiten lo conocido', () => {
    expect(columnasDe('cocina', { kitchen_print_mode: 'label', ticket_template: 'bed' }))
      .toEqual({ kitchen_print_mode: 'label', ticket_template: 'bed' })
    // Un valor inventado cae en el default seguro, no se guarda tal cual
    expect(columnasDe('cocina', { kitchen_print_mode: 'laser', ticket_template: 'xx' }))
      .toEqual({ kitchen_print_mode: 'thermal', ticket_template: null })
    expect(columnasDe('cocina', undefined))
      .toEqual({ kitchen_print_mode: 'thermal', ticket_template: null })
  })

  /* Demo Company A tiene térmica pero la usa para retail: apagar el ticket del
     comedor no debe requerir al operador, lo decide quien opera la unidad. */
  it('el ticket al cobrar se puede apagar y prender', () => {
    expect(columnasDe('print_ticket', true)).toEqual({ print_ticket: 1 })
    expect(columnasDe('print_ticket', 1)).toEqual({ print_ticket: 1 })
    expect(columnasDe('print_ticket', false)).toEqual({ print_ticket: 0 })
    expect(columnasDe('print_ticket', 0)).toEqual({ print_ticket: 0 })
  })

  it('la marca del reporte cae en operador si no está en el registro', () => {
    expect(columnasDe('report_brand', 'demo-c')).toEqual({ report_brand: 'demo-c' })
    expect(columnasDe('report_brand', 'inventada')).toEqual({ report_brand: 'operador' })
  })

  it('el modo de semana solo es lunes o mes', () => {
    expect(columnasDe('week_mode', 'mes')).toEqual({ week_mode: 'mes' })
    expect(columnasDe('week_mode', 'quincena')).toEqual({ week_mode: 'lunes' })
  })
})

/* Una llave con espacios de más deja de casar con la opción de doble porción y
   ese extra NO factura, sin que nadie lo note. Igual con las áreas dobles: un
   "UMAE " con espacio deja de doblar media pediatría. */
describe('mapas y áreas de facturación', () => {
  it('recorta llaves y valores', () => {
    expect(mapaLimpio({ '  proteina  ': '  Porción Doble  ' }))
      .toEqual({ proteina: 'Porción Doble' })
  })

  it('descarta las entradas sin servicio', () => {
    expect(mapaLimpio({ proteina: 'Porción Doble', fruta: '', postre: null, extra: '   ' }))
      .toEqual({ proteina: 'Porción Doble' })
  })

  it.each([[null], [undefined], ['texto'], [[]]])('un mapa inválido (%s) queda vacío', (v) => {
    expect(mapaLimpio(v)).toEqual({})
  })

  it('las áreas se recortan y se descartan las vacías', () => {
    expect(areasLimpias(['  UMAE  ', '', '   ', 'Pediatría'])).toEqual(['UMAE', 'Pediatría'])
  })

  it.each([[null], [undefined], ['UMAE'], [{}]])('unas áreas inválidas (%s) quedan en lista vacía', (v) => {
    expect(areasLimpias(v)).toEqual([])
  })

  it('la facturación se guarda como JSON, no como objeto', () => {
    const cols = columnasDe('billing', {
      auto_charge: true, charge_base_service: ' Servicio de Alimentos ',
      charge_extras_map: { proteina: 'Porción Doble' }, charge_double_areas: ['UMAE'],
    })
    expect(cols.auto_charge).toBe(1)
    expect(cols.charge_base_service).toBe('Servicio de Alimentos')
    expect(JSON.parse(cols.charge_extras_map)).toEqual({ proteina: 'Porción Doble' })
    expect(JSON.parse(cols.charge_double_areas)).toEqual(['UMAE'])
    expect(JSON.parse(cols.charge_bulk_map)).toEqual({})
  })
})

describe('guardar ajustes', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'updateSettings').mockResolvedValue()
  })

  it('sin ningún campo conocido no escribe nada', async () => {
    await expect(service.saveSettings(ADMIN, 7, {})).rejects.toThrow(/al menos un campo/)
    await expect(service.saveSettings(ADMIN, 7, { name: 'x' })).rejects.toThrow(/al menos un campo/)
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  it('junta varios ajustes en un solo UPDATE', async () => {
    await service.saveSettings(ADMIN, 7, { week_mode: 'mes', silent_print: 1 })
    expect(repo.updateSettings).toHaveBeenCalledTimes(1)
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { week_mode: 'mes', silent_print: 1 })
  })

  /* 🚨 Se valida TODO antes de escribir: con un UPDATE por bloque, un 403 a la
     mitad dejaba aplicado el ajuste anterior y rechazado el siguiente. */
  it('si un campo se rechaza, NINGUNO se guarda', async () => {
    await expect(service.saveSettings(ADC, 7, { week_mode: 'mes', timezone_offset: -5 }))
      .rejects.toThrow(/restringida al operador/i)
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  it('ignora los campos que no son ajustes', async () => {
    await service.saveSettings(ADMIN, 7, { week_mode: 'mes', active: 0, name: 'otro' })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { week_mode: 'mes' })
  })
})

describe('borrado definitivo', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'getById').mockResolvedValue({ id: 7, name: 'Demo Company C' })
    vi.spyOn(repo, 'borrarConDependientes').mockResolvedValue()
  })

  it('borra una unidad vacía', async () => {
    vi.spyOn(repo, 'contarDependientes').mockResolvedValue({ empleados: 0, cobros: 0, comandas: 0 })
    await expect(service.removePermanently(7)).resolves.toBe('Demo Company C')
    expect(repo.borrarConDependientes).toHaveBeenCalledWith(7)
  })

  /* Con historial se DESACTIVA, no se borra: esas filas sostienen cobros y
     comandas ya facturados. */
  it.each([
    ['empleados', { empleados: 3, cobros: 0, comandas: 0 }],
    ['cobros',    { empleados: 0, cobros: 5, comandas: 0 }],
    ['comandas',  { empleados: 0, cobros: 0, comandas: 9 }],
  ])('se niega si tiene %s', async (_, cuentas) => {
    vi.spyOn(repo, 'contarDependientes').mockResolvedValue(cuentas)
    await expect(service.removePermanently(7)).rejects.toMatchObject({ status: 409 })
    expect(repo.borrarConDependientes).not.toHaveBeenCalled()
  })

  it('una unidad inexistente da 404', async () => {
    vi.spyOn(repo, 'getById').mockResolvedValue(null)
    await expect(service.removePermanently(99)).rejects.toMatchObject({ status: 404 })
  })
})

describe('detalle de una unidad', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'getById').mockResolvedValue({ id: 7, name: 'Demo Company C' })
    vi.spyOn(repo, 'servicesOf').mockResolvedValue([])
  })

  // `alcance` viene de scopeClient: atado a su unidad, no puede mirar otra.
  it('un usuario atado a su unidad no ve otra', async () => {
    await expect(service.detail(99, 7)).rejects.toMatchObject({ status: 403 })
    expect(repo.getById).not.toHaveBeenCalled()
  })

  it('super_admin (sin alcance) ve cualquiera', async () => {
    await expect(service.detail(99, null)).resolves.toMatchObject({ id: 7 })
  })
})

/* Servicio de grupo acotado: con esto en 1, un empleado SIN fila de acceso ya
   no lo cobra. Cierra el hueco de las altas posteriores a configurar el panel
   (los 37 de Demo Company A que heredaban "Sores"). */
describe('servicio contratado', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'upsertService').mockResolvedValue({ lastID: 5 })
  })

  it('exige el servicio', async () => {
    await expect(service.setService(7, {})).rejects.toMatchObject({ status: 400 })
  })

  it('por default NO restringe (el comportamiento de siempre)', async () => {
    await service.setService(7, { service_type_id: 3 })
    expect(repo.upsertService).toHaveBeenCalledWith(7, 3, 0, 0, 0)
  })

  it.each([[1], [true], ['1']])('con requires_access=%s restringe', async (v) => {
    await service.setService(7, { service_type_id: 3, requires_access: v })
    expect(repo.upsertService).toHaveBeenCalledWith(7, 3, 0, 0, 1)
  })

  it('conserva los límites al cambiar la restricción', async () => {
    await service.setService(7, { service_type_id: 3, daily_limit: 2, weekly_limit: 10, requires_access: 1 })
    expect(repo.upsertService).toHaveBeenCalledWith(7, 3, 2, 10, 1)
  })

  /* 🚨 Grupo de consumo. `undefined` NO es «quitarlo»: el toggle de «Solo
     empleados autorizados» y el alta mandan este mismo POST sin conocer el grupo,
     y si cada guardado lo borrara, la cena de Demo Company D volvería a partirse en dos
     sin que nadie lo note. */
  describe('grupo de consumo', () => {
    it('sin el campo NO se manda al repositorio (no se toca lo guardado)', async () => {
      await service.setService(7, { service_type_id: 3, requires_access: 1 })
      expect(repo.upsertService.mock.calls[0]).toHaveLength(5)
    })

    it('se normaliza: sin espacios de más y en minúsculas', async () => {
      await service.setService(7, { service_type_id: 3, consumption_group: '  Cena   Demo Company D ' })
      expect(repo.upsertService).toHaveBeenCalledWith(7, 3, 0, 0, 0, 'cena demo company d')
    })

    it.each([[''], ['   '], [null]])('%j lo QUITA (null), no lo deja como está', async (v) => {
      await service.setService(7, { service_type_id: 3, consumption_group: v })
      expect(repo.upsertService).toHaveBeenCalledWith(7, 3, 0, 0, 0, null)
    })

    it.each([['x'.repeat(31)], ["cena'; DROP"], ['-cena'], [42], [{}]])(
      '%j se rechaza con 400 y no escribe', async (v) => {
      await expect(service.setService(7, { service_type_id: 3, consumption_group: v }))
        .rejects.toMatchObject({ status: 400 })
      expect(repo.upsertService).not.toHaveBeenCalled()
    })

    it('acepta acentos y 30 caracteres justos', async () => {
      await service.setService(7, { service_type_id: 3, consumption_group: 'Cena Nocturna' })
      await service.setService(7, { service_type_id: 3, consumption_group: 'a'.repeat(30) })
      expect(repo.upsertService).toHaveBeenCalledTimes(2)
    })
  })
})

describe('día operativo (operating_day_start)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'updateSettings').mockResolvedValue()
  })

  it('guarda una hora entera 0-23', async () => {
    await service.saveSettings(ADMIN, 7, { operating_day_start: 7 })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { operating_day_start: 7 })
    await service.saveSettings(ADMIN, 7, { operating_day_start: '0' })
    expect(repo.updateSettings).toHaveBeenLastCalledWith(7, { operating_day_start: 0 })
  })

  // Un vacío NO es «0»: Number('') y Number(null) dan 0 y moverían el corte sin querer.
  it.each([[''], [null], [24], [-1], [7.5], ['abc']])('%j se rechaza con 400', async (v) => {
    await expect(service.saveSettings(ADMIN, 7, { operating_day_start: v }))
      .rejects.toMatchObject({ status: 400 })
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  it('el ADC no lo mueve', async () => {
    await expect(service.saveSettings(ADC, 7, { operating_day_start: 7 }))
      .rejects.toMatchObject({ status: 403 })
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })
})

describe('métodos de cobro', () => {
  beforeEach(() => vi.restoreAllMocks())

  // Devuelve SIEMPRE todos, para que la pantalla pueda encender el que falte.
  it('lista los no configurados como apagados', async () => {
    vi.spyOn(repo, 'scanMethodsOf').mockResolvedValue([{ method: 'biometric', enabled: 1 }])
    const r = await service.scanMethods(7)
    expect(r.map(m => [m.key, m.enabled]))
      .toEqual([['employee_number', 0], ['biometric', 1], ['external_device', 0]])
  })

  /* 🚨 Huella y facial son métodos DISTINTOS: el cliente de comedor tiene
     facial y no huella, así que habilitar uno no puede habilitar al otro. */
  it('huella y facial son independientes', async () => {
    vi.spyOn(repo, 'scanMethodsOf').mockResolvedValue([{ method: 'external_device', enabled: 1 }])
    const r = await service.scanMethods(7)
    expect(r.find(m => m.key === 'external_device').enabled).toBe(1)
    expect(r.find(m => m.key === 'biometric').enabled).toBe(0)
  })

  /* ⚠️ Este orden desempata ENTRE MÉTODOS CON APARATO. Desde sep-2026 la
     pestaña inicial la decide `metodoInicial()` (client/src/utils/metodosCobro),
     que siempre prefiere un aparato sobre teclear — así que el número ya no se
     roba el arranque de una unidad facial. Pero si una unidad tuviera huella Y
     facial, sigue mandando este orden: abre en huella, que es la que ya opera. */
  it('facial va al final del catálogo', async () => {
    expect(service.ALL_METHODS.map(m => m.key))
      .toEqual(['employee_number', 'biometric', 'external_device'])
  })

  it('acepta facial como método válido', async () => {
    vi.spyOn(repo, 'upsertScanMethod').mockResolvedValue()
    await service.setScanMethod(7, 'external_device', 1)
    expect(repo.upsertScanMethod).toHaveBeenCalledWith(7, 'external_device', 1)
  })

  it('rechaza un método inventado', async () => {
    vi.spyOn(repo, 'upsertScanMethod').mockResolvedValue()
    await expect(service.setScanMethod(7, 'rfid', 1)).rejects.toThrow(/inválido/i)
    expect(repo.upsertScanMethod).not.toHaveBeenCalled()
  })
})

/* Bandera de COMEDOR: en un hospital no hay plantilla que cobre, así que la pantalla de Consumo ni
   siquiera aplica. Se enciende desde Consumo (ajuste del operador), no desde el modal de Clientes. */
describe('detalle por colaborador (ajuste del operador, de comedor)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.spyOn(repo, 'updateSettings').mockResolvedValue()
    vi.spyOn(repo, 'getById').mockResolvedValue({ id: 7, type: 'comedor' })
    vi.spyOn(repo, 'update').mockResolvedValue()
  })

  it('el operador lo enciende y se guarda 1', async () => {
    await service.saveSettings(ADMIN, 7, { shows_employee_detail: 1 })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { shows_employee_detail: 1 })
  })

  it('apagarlo guarda 0 y NO consulta el tipo de unidad', async () => {
    await service.saveSettings(ADMIN, 7, { shows_employee_detail: 0 })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { shows_employee_detail: 0 })
    expect(repo.getById).not.toHaveBeenCalled()
  })

  it('en una dual se puede encender (tiene comedor)', async () => {
    repo.getById.mockResolvedValue({ id: 7, type: 'comedor,hospital' })
    await service.saveSettings(ADMIN, 7, { shows_employee_detail: true })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { shows_employee_detail: 1 })
  })

  it.each([['hospital'], ['retail']])('🚨 en una unidad %s se RECHAZA con 400 y no escribe', async (tipo) => {
    repo.getById.mockResolvedValue({ id: 7, type: tipo })
    await expect(service.saveSettings(ADMIN, 7, { shows_employee_detail: 1 }))
      .rejects.toMatchObject({ status: 400 })
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  it('una unidad que no existe da 404', async () => {
    repo.getById.mockResolvedValue(null)
    await expect(service.saveSettings(ADMIN, 7, { shows_employee_detail: 1 }))
      .rejects.toMatchObject({ status: 404 })
  })

  it('el ADC no lo mueve', async () => {
    await expect(service.saveSettings(ADC, 7, { shows_employee_detail: 1 })).rejects.toMatchObject({ status: 403 })
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  it('el admin de esa unidad sí lo mueve', async () => {
    await service.saveSettings(GESTOR, GESTOR.client_id, { shows_employee_detail: 1 })
    expect(repo.updateSettings).toHaveBeenCalledWith(GESTOR.client_id, { shows_employee_detail: 1 })
  })

  it('el admin de OTRA unidad no lo mueve', async () => {
    await expect(service.saveSettings(GESTOR, GESTOR.client_id + 1, { shows_employee_detail: 1 }))
      .rejects.toMatchObject({ status: 403 })
    expect(repo.updateSettings).not.toHaveBeenCalled()
  })

  // Antes lo apagaba banderasDe al cambiar el tipo; ahora lo hace update() porque el modal ya no lo manda
  it('🚨 si una unidad deja de tener comedor al editarla, la bandera se apaga', async () => {
    await service.update(7, { name: 'X', type: 'hospital' })
    expect(repo.updateSettings).toHaveBeenCalledWith(7, { shows_employee_detail: 0 })
  })

  it('si sigue teniendo comedor, editar la unidad NO toca la bandera', async () => {
    await service.update(7, { name: 'X', type: 'comedor' })
    expect(repo.updateSettings).not.toHaveBeenCalled()
    expect(repo.update.mock.calls[0][1]).not.toHaveProperty('shows_employee_detail')
  })
})
