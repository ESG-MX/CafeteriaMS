/* Grupos de consumo y su borrador en pantalla (Configuración → Servicios).
   Lógica PURA: vitest corre en `node` y no monta React, así que lo que la
   pantalla decide vive aquí. Ver CLAUDE.md → Grupo de consumo y día operativo.

   Un grupo hace que varios servicios cuenten como UNO para el límite diario (la
   cena de Demo Company D, partida en dos porque un horario no puede cruzar la medianoche).
   Se elige de una lista en vez de teclearse: «cena» y «cenna» serían dos grupos
   distintos y el límite se partiría en silencio. */

/* Nombres de grupo que ofrece la pantalla. Son etiquetas, no reglas: el servidor
   acepta cualquier texto válido. Un grupo ya guardado que no esté aquí se sigue
   mostrando (ver `opcionesDeGrupo`). */
export const GRUPOS_CONSUMO = Object.freeze(['desayuno', 'comida', 'cena'])

const norm = (g) => String(g ?? '').trim().toLowerCase()

/* Cómo se MUESTRA un grupo: «cena» → «Cena». Solo es presentación: se guarda y se
   compara en minúsculas (`norm`), así que «Cena» y «cena» siguen siendo el mismo. */
export const etiquetaDeGrupo = (g) => {
  const t = norm(g)
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/* Opciones del menú: la lista fija más lo que la unidad ya tenga guardado, para
   que un valor heredado no desaparezca del selector ni se pierda al guardar. */
export function opcionesDeGrupo(contratados = []) {
  const extra = contratados.map(s => norm(s.consumption_group))
    .filter(g => g && !GRUPOS_CONSUMO.includes(g))
  return [...GRUPOS_CONSUMO, ...new Set(extra)]
}

/* Posición del grupo en el menú, para asignarle SIEMPRE el mismo color: el orden
   sale de `opcionesDeGrupo` (lista fija + lo guardado), no del orden de las filas,
   así «Cena» no cambia de color al reordenarse o al quitar otro servicio.
   -1 = sin grupo. La paleta es presentación y vive en la pantalla; aquí solo el
   índice, que es lo que se puede probar sin montar React. */
export const indiceDeGrupo = (grupo, contratados = []) =>
  norm(grupo) ? opcionesDeGrupo(contratados).indexOf(norm(grupo)) : -1

/* El grupo que muestra la fila: el borrador si lo hay (incluido '' = «sin grupo»)
   y si no, lo guardado. */
export function grupoEfectivo(servicio, borrador = {}) {
  const id = servicio.service_type_id
  return id in borrador ? norm(borrador[id]) : norm(servicio.consumption_group)
}

/* ¿La unidad usa algún grupo, contando lo que aún no se guarda? Decide si se
   ofrece la hora de inicio del día operativo: sin grupos no significa nada. */
export const usaGrupos = (contratados = [], borrador = {}) =>
  contratados.some(s => grupoEfectivo(s, borrador) !== '')

/* Qué hay que guardar. Solo lo que CAMBIÓ: mandar todo reescribiría límites y
   permisos de servicios que nadie tocó. `corte` es null cuando no cambió. */
export function cambiosPendientes({ contratados = [], borrador = {}, corte, borradorCorte = null }) {
  const grupos = contratados
    .filter(s => grupoEfectivo(s, borrador) !== norm(s.consumption_group))
    .map(s => ({ service_type_id: s.service_type_id, grupo: grupoEfectivo(s, borrador) }))
  const cambiaCorte = borradorCorte !== null && borradorCorte !== corte
  return {
    grupos,
    corte: cambiaCorte ? borradorCorte : null,
    total: grupos.length + (cambiaCorte ? 1 : 0),
  }
}

/* Con grupos pero sin hora de inicio el día operativo es el calendario, y la cena
   de la madrugada NO se agrupa con la de la noche anterior: es justo el caso que
   se quiere cerrar. Se avisa; no se bloquea. */
export const faltaHoraInicio = ({ contratados, borrador, corte, borradorCorte = null }) =>
  usaGrupos(contratados, borrador) && (borradorCorte ?? corte) === 0
