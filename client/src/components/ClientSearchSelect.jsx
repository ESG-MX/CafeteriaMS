import SearchSelect from './SearchSelect'
import { M, tiene } from '../context/modulos'
import { iconosDe } from '../utils/tipoUnidad'

// Selector de empresa con buscador — wrapper de SearchSelect que añade el
// badge 🏥 para unidades de tipo hospital.
//   - onChange recibe el cliente completo, o null si se elige "Todos"
//     (solo cuando allowClear está activo; en formularios queda en false).
export default function ClientSearchSelect({
  clients, value, onChange,
  placeholder = 'Buscar empresa...',
  allowClear  = false,
  clearLabel  = 'Todas',
}) {
  return (
    <SearchSelect
      options={clients}
      value={value}
      onChange={onChange}
      placeholder={placeholder}
      allowClear={allowClear}
      clearLabel={clearLabel}
      renderBadge={c => tiene(c.type, M.HOSPITAL)
        ? <span className="text-[10px] text-blue-500">{iconosDe(c.type)}</span>
        : null}
    />
  )
}
