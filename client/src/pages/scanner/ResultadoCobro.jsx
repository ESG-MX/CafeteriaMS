import { fechaTicket } from '../../utils/formato'

/* Lo que ve quien está en la fila cuando el cobro se resuelve. */
/* `envio`: en qué quedó un cobro sin red al subir la cola (ver envioDelCobro).
   El rechazado ni llega aquí: el Scanner no pinta la tarjeta. */
export default function ResultadoCobro({ result, envio, imprimeTicket, onReimprimir, showTicket, setShowTicket, muestraPrecio }) {
  return (
            <div className={`mt-5 rounded-xl p-6 text-center shadow-sm transition-all
              ${result.status === 'approved'
                ? 'bg-green-50 border-2 border-green-400'
                : 'bg-red-50 border-2 border-red-400'}`}>
              <div className="text-5xl mb-3">
                {result.status === 'approved' ? '✅' : '❌'}
              </div>
              {result.status === 'approved' ? (
                <>
                  <p className="text-lg font-bold text-green-800">
                    {result.employee_name || result.employee_number}
                  </p>
                  <p className="text-green-700 text-sm">{result.service_name}</p>
                  {/* En una dual simple solo ciertos roles ven el precio (utils/precios.js). */}
                  {muestraPrecio && (
                    <p className="text-3xl font-bold text-green-900 mt-2">
                      ${result.price?.toFixed(2)}
                    </p>
                  )}
                  <p className="text-xs text-green-600 mt-2">
                    {fechaTicket(result.timestamp)}
                  </p>
                  {/* Anunciar "cobro registrado" a secas haría creer que se cobró de nuevo */}
                  {result.duplicada && (
                    <p className="mt-2 text-xs text-green-800 bg-green-100 rounded-lg px-3 py-1.5">
                      Este cobro ya estaba registrado. No se cobró de nuevo.
                    </p>
                  )}
                  {/* 🚨 Sin esto, un cobro decidido por la terminal se leería
                      como validado por central — y su límite no se consultó. */}
                  {result.local && envio === 'subido' && (
                    <p className="mt-2 text-xs text-green-800 bg-green-100 rounded-lg px-3 py-1.5">
                      Cobrado sin conexión. Ya se envió a la central.
                    </p>
                  )}
                  {result.local && envio !== 'subido' && (
                    <p className="mt-2 text-xs text-amber-800 bg-amber-100 rounded-lg px-3 py-1.5">
                      Cobrado sin conexión. Se enviará cuando vuelva la red.
                    </p>
                  )}
                  {result.excedente && (
                    <p className="mt-2 text-xs text-amber-800 bg-amber-100 rounded-lg px-3 py-1.5">
                      Registrado como excedente: {result.excedente_motivo}
                    </p>
                  )}
                  <div className="mt-4 flex items-center justify-center gap-2">
                    {/* Un botón que no imprime nada estorba más que faltar */}
                    {imprimeTicket && (
                      <button
                        onClick={onReimprimir}
                        className="flex items-center gap-1.5 text-xs text-green-700 border border-green-400 rounded-lg px-3 py-1.5 hover:bg-green-100 transition-colors"
                      >
                        🖨️ Reimprimir
                      </button>
                    )}
                    <button
                      onClick={() => setShowTicket(v => !v)}
                      className="flex items-center gap-1.5 text-xs text-gray-600 border border-gray-300 rounded-lg px-3 py-1.5 hover:bg-gray-100 transition-colors"
                    >
                      {showTicket ? '🔼 Ocultar' : '🧾 Ver ticket'}
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-red-700 font-semibold">{result.reason}</p>
              )}
            </div>
  )
}
