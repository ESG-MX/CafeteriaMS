/* Un filtro de servicios sin nombres repetidos.

   Un servicio que cruza la medianoche se parte en DOS (la cena de Demo Company D: 20:00-23:59 y
   00:00-07:00) con el mismo nombre y precio. En un filtro salían como dos «Cena»
   idénticas y nadie sabía cuál elegir. Aquí se juntan por nombre: la opción lleva TODOS
   los ids (`'25,26'`), y el servidor los acepta como lista (`server/lib/filtros.js`).

   Se compara sin distinguir mayúsculas ni espacios de más, y sale con el nombre de la
   primera aparición. Un servicio con nombre único queda con su id solo, igual que antes. */
const clave = (n) => String(n ?? '').trim().toLowerCase().replace(/\s+/g, ' ')

export function serviciosPorNombre(servicios = []) {
  const grupos = new Map()
  for (const s of servicios) {
    const k = clave(s.name)
    if (!k) continue
    if (!grupos.has(k)) grupos.set(k, { name: s.name, ids: [] })
    grupos.get(k).ids.push(s.id)
  }
  return [...grupos.values()].map(g => ({ id: g.ids.join(','), name: g.name, ids: g.ids }))
}
