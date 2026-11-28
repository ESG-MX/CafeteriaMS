/* Panel del cobro por NÚMERO DE EMPLEADO. Es el camino de producción de
   Demo Company A, que lo dispara con su lector de código de barras — emula un
   teclado, así que llega como texto tecleado y Enter. */
export default function PanelNumero({ meta, onSubmit, identifier, setIdentifier, loading, inputRef, activeMethod }) {
  return (
            <form onSubmit={onSubmit} className="bg-white rounded-xl shadow p-6 flex flex-col gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  {meta.icon} {meta.inputLabel}
                </label>
                <input
                  ref={inputRef}
                  value={identifier}
                  onChange={e => setIdentifier(e.target.value)}
                  placeholder={meta.placeholder}
                  className={`w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 transition
                    ${loading ? 'bg-gray-50 text-gray-400' : 'focus:ring-primary'}`}
                  autoComplete="off"
                  disabled={loading}
                />
                {activeMethod === 'employee_number' && (
                  <p className="text-xs text-gray-400 mt-2 flex items-center gap-1">
                    <kbd className="px-1.5 py-0.5 bg-gray-100 border border-gray-300 rounded text-gray-500 font-mono text-xs">Enter</kbd>
                    El servicio se asigna automáticamente según el horario actual
                  </p>
                )}
              </div>

              {activeMethod === 'employee_number' && loading && (
                <div className="flex items-center justify-center gap-2 py-2 text-primary text-sm">
                  <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                  </svg>
                  Procesando cobro...
                </div>
              )}
            </form>

  )
}
