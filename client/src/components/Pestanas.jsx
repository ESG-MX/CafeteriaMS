/* Las pestañas de las pantallas que tienen varias vistas del mismo módulo.

   Estaba copiado en CUATRO (`Configuracion`, `Vales`, `HistorialComandas`,
   `Extraordinarios`) y se notó al arreglarles los bordes: hubo que tocar las
   cuatro para el mismo cambio. Mismo precedente que `Toggle.jsx` y `KpiCard.jsx`.

   ⚠️ Los bordes NO son cosmética suelta: `overflow-x-auto` obliga al navegador a
   calcular `overflow-y` como `auto` —regla de CSS, no se puede dejar en
   `visible`—, así que dibujaba una barra vertical con sus flechas a la derecha
   aunque las pestañas quepan de sobra. Se ocultan las dos; el desplazamiento
   sigue vivo en pantallas angostas.

   ⚠️ Y por lo mismo NO lleva `-mb-px` en los botones (oct-2026, B-18): ese margen
   negativo hacía que el borde naranja sobresaliera 1 px del contenedor, y como
   `overflow-y` no es `visible`, ese píxel era contenido desplazable: con la rueda
   el contenedor subía 1 px y el subrayado desaparecía. Medido: scrollHeight 34 vs
   clientHeight 33 antes; 34 vs 34 después. `overflow-y-hidden` cierra la otra
   puerta. */

export default function Pestanas({ opciones, activa, onCambio }) {
  return (
    <div className="flex gap-1 border-b border-gray-200 mb-5 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {opciones.map(({ id, label }) => (
        <button key={id} onClick={() => onCambio(id)}
          className={`px-4 py-2 text-sm font-medium whitespace-nowrap rounded-t-lg border-b-2 transition-colors
            focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
            activa === id
              ? 'border-primary text-primary'
              : 'border-transparent text-gray-500 hover:text-gray-700 hover:bg-gray-50'}`}>
          {label}
        </button>
      ))}
    </div>
  )
}
