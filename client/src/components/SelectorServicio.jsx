/* Selector de servicio (desayuno / comida / cena): tres tarjetas con la franja lateral de las
   tarjetas de Cocina. La franja y el borde del elegido van en naranja de la marca; las demás
   quedan en gris. Sin emojis: se veían distinto en cada sistema operativo.
   Controlado: `value` es la llave y `onChange` recibe la llave. */
export default function SelectorServicio({ value, onChange, opciones, disabled = false }) {
  return (
    <div role="radiogroup" className="grid grid-cols-3 gap-2">
      {opciones.map(m => {
        const on = value === m.key
        return (
          <button key={m.key} type="button" role="radio" aria-checked={on} disabled={disabled}
            onClick={() => onChange(m.key)}
            className={`py-2.5 rounded-lg border-2 border-l-[6px] text-sm font-semibold text-gray-900 transition-colors
              disabled:opacity-40 ${on ? 'bg-white border-primary'
                                       : 'bg-white border-gray-200 border-l-gray-300 hover:border-primary/60 hover:border-l-primary/60 hover:bg-gray-50'}`}>
            {m.label}
          </button>
        )
      })}
    </div>
  )
}
