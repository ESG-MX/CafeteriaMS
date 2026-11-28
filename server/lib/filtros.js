/* Lista de ids que llega por la query: `25,26` (o `25`). Es lo que permite que un filtro
   de pantalla cubra VARIOS servicios con el mismo nombre —las dos «Cena» de Demo Company D,
   partidas por la medianoche— sin que la pantalla muestre dos opciones iguales.

   Devuelve `null` si NO se pidió filtro, y una lista (posiblemente vacía) si se pidió.
   🚨 Una lista vacía significa «pidió algo que no es válido»: quien llama debe devolver
   cero filas, NO ignorar el filtro — ignorarlo mostraría TODO a quien pidió algo concreto. */
function idsDeFiltro(valor) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return null
  const ids = String(valor).split(',').map(s => s.trim())
    .filter(s => /^\d+$/.test(s)).map(Number)
  return [...new Set(ids)].slice(0, 50)
}

module.exports = { idsDeFiltro }
