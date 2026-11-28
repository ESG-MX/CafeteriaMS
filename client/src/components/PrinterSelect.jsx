import { useState, useEffect } from 'react'
import { listPrinters, getPreferredPrinter, setPreferredPrinter } from '../utils/printer'

// Selector de impresora por máquina (se recuerda en localStorage de este navegador).
// Vacío = usa la predeterminada de Windows.
export default function PrinterSelect() {
  const [printers, setPrinters] = useState([])
  const [sel, setSel] = useState(getPreferredPrinter() || '')
  const [loading, setLoading] = useState(false)

  const loadList = async () => {
    setLoading(true)
    try { setPrinters(await listPrinters()) } finally { setLoading(false) }
  }
  useEffect(() => { loadList() }, [])

  const pick = (name) => { setSel(name); setPreferredPrinter(name || null) }

  return (
    <label className="flex items-center gap-1.5 text-xs text-gray-500">
      🖨️
      <select value={sel} onChange={e => pick(e.target.value)} onMouseDown={loadList}
        className="border rounded-lg px-2 py-1.5 text-xs max-w-[220px] focus:outline-none focus:ring-2 focus:ring-primary">
        <option value="">Predeterminada de Windows</option>
        {loading && printers.length === 0 && <option disabled>Buscando impresoras…</option>}
        {printers.map(p => <option key={p} value={p}>{p}</option>)}
        {sel && !printers.includes(sel) && <option value={sel}>{sel}</option>}
      </select>
    </label>
  )
}
