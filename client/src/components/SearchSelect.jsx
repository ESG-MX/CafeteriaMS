import { useState, useEffect, useRef } from 'react'
import { siguienteActivo, acotarActivo } from '../utils/navegacionLista'

// Selector genérico con buscador — maneja listas largas (cientos) sin saturar.
// onChange recibe el objeto seleccionado completo, o null si se elige "Todos"
// (solo cuando allowClear está activo).
//
// Teclado: ↑ y ↓ recorren la lista, Enter elige la fila marcada, Esc cierra y Tab
// sale. 🚨 Enter NUNCA envía el formulario que contiene al selector: antes, en la
// captura por piso, un Enter en el buscador de dietas registraba la comanda entera.
export default function SearchSelect({
  options = [],
  value,
  onChange,
  getKey   = o => o.id,
  getLabel = o => o.name,
  renderBadge,
  placeholder = 'Buscar...',
  allowClear  = false,
  clearLabel  = 'Todos',
  className   = '',
}) {
  const [q, setQ]       = useState('')
  const [open, setOpen] = useState(false)
  const [activo, setActivo] = useState(0)   // fila marcada con el teclado (o con el ratón)
  const boxRef   = useRef(null)
  const listaRef = useRef(null)
  const selected = options.find(o => String(getKey(o)) === String(value))

  useEffect(() => {
    const onDoc = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  const needle   = q.trim().toLowerCase()
  const filtered = options
    .filter(o => getLabel(o).toLowerCase().includes(needle))
    .slice(0, 50)

  // Filas navegables en el orden en que se dibujan: "Todos" (null) y las coincidencias.
  const filas = allowClear ? [null, ...filtered] : filtered
  const act   = acotarActivo(activo, filas.length)

  // Al moverse con el teclado la fila marcada tiene que seguir a la vista.
  useEffect(() => {
    if (open) listaRef.current?.children[act]?.scrollIntoView?.({ block: 'nearest' })
  }, [act, open])

  const elegir = (o) => { onChange(o); setOpen(false) }

  const alTeclear = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { setQ(''); setOpen(true); setActivo(0); return }
      setActivo(siguienteActivo(act, e.key, filas.length))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && filas.length) elegir(filas[act])
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); setOpen(false) }
    } else if (e.key === 'Tab') {
      setOpen(false)
    }
  }

  const marca = (i) => (i === act ? 'bg-gray-100' : '')
  const desplazamiento = allowClear ? 1 : 0

  return (
    <div className={`relative ${className}`} ref={boxRef}>
      <input
        value={open ? q : (selected ? getLabel(selected) : '')}
        onChange={e => { setQ(e.target.value); setOpen(true); setActivo(0) }}
        onFocus={() => { setQ(''); setOpen(true); setActivo(0) }}
        onKeyDown={alTeclear}
        role="combobox" aria-expanded={open} autoComplete="off"
        placeholder={allowClear && !selected ? clearLabel : placeholder}
        className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary"
      />
      {open && (
        <div ref={listaRef} role="listbox"
          className="absolute z-20 left-0 right-0 mt-1 bg-white border rounded-lg shadow-lg max-h-60 overflow-auto">
          {allowClear && (
            <button type="button" role="option" aria-selected={act === 0}
              onClick={() => elegir(null)} onMouseEnter={() => setActivo(0)}
              className={`w-full text-left px-3 py-2 text-sm text-gray-500 hover:bg-gray-50 ${marca(0)}`}>
              {clearLabel}
            </button>
          )}
          {filtered.length === 0 ? (
            <div className="px-3 py-2 text-xs text-gray-400">Sin coincidencias</div>
          ) : filtered.map((o, i) => (
            <button key={getKey(o)} type="button" role="option" aria-selected={i + desplazamiento === act}
              onClick={() => elegir(o)} onMouseEnter={() => setActivo(i + desplazamiento)}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex items-center justify-between gap-2 ${marca(i + desplazamiento)}`}>
              <span>{getLabel(o)}</span>
              {renderBadge?.(o)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
