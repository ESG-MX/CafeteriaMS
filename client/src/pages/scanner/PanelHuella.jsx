import { BIO_STATUS } from '../../utils/biometric'

/* Panel del lector de HUELLA: el ícono con su estado y la guía de
   colocación. La plomería del dispositivo vive en hooks/useLectorHuella.js;
   aquí solo se pinta lo que ese hook reporta. */
export default function PanelHuella({ lector }) {
  return (
            <div className="bg-white rounded-xl shadow p-6 flex flex-col items-center gap-4">
              {/* Ícono de huella con estado animado.
                  CAPTURING = lector en espera del dedo (estado normal del loop) */}
              <div className={`w-24 h-24 rounded-full flex items-center justify-center text-5xl transition-all
                ${lector.mensaje ? 'bg-blue-50 ring-4 ring-blue-400 animate-pulse'
                  : lector.estado === BIO_STATUS.CAPTURING ? 'bg-indigo-50 ring-2 ring-indigo-300'
                    : lector.estado === BIO_STATUS.READY ? 'bg-indigo-50 ring-2 ring-indigo-300'
                      : lector.estado === BIO_STATUS.NO_DEVICE ? 'bg-amber-50 ring-2 ring-amber-300'
                        : 'bg-gray-50 ring-2 ring-gray-200'}`}>
                👆
              </div>

              {/* Mensaje de estado del lector */}
              <div className="text-center">
                <p className={`text-sm font-medium
                  ${lector.mensaje ? 'text-blue-700'
                    : lector.estado === BIO_STATUS.CAPTURING ? 'text-indigo-700'
                      : lector.estado === BIO_STATUS.READY ? 'text-indigo-700'
                        : lector.estado === BIO_STATUS.NO_DEVICE ? 'text-amber-700'
                          : 'text-gray-500'}`}>
                  {lector.mensaje || (
                    lector.estado === BIO_STATUS.CAPTURING ? 'Coloca el dedo en el lector' :
                      lector.estado === BIO_STATUS.READY ? 'Coloca el dedo en el lector' :
                        lector.estado === BIO_STATUS.CONNECTING ? 'Conectando al servicio biométrico...' :
                          lector.estado === BIO_STATUS.NO_DEVICE ? 'Lector no detectado' :
                            lector.estado === BIO_STATUS.ERROR ? 'Error del lector' :
                              'Servicio biométrico desconectado'
                  )}
                </p>
                {/* Guía de colocación (mala calidad de captura) */}
                {lector.pista && !lector.mensaje && (
                  <p className="text-sm text-amber-600 font-semibold mt-1">⚠️ {lector.pista}</p>
                )}
                {(lector.estado === BIO_STATUS.CAPTURING || lector.estado === BIO_STATUS.READY) && !lector.mensaje && !lector.pista && (
                  <p className="text-xs text-gray-400 mt-1">
                    Detección automática activa — no se necesita presionar nada
                  </p>
                )}
                {lector.estado === BIO_STATUS.NO_DEVICE && (
                  <p className="text-xs text-gray-400 mt-1">
                    Conecta el DigitalPersona 4500 por USB
                  </p>
                )}
                {(lector.estado === BIO_STATUS.DISCONNECTED || lector.estado === BIO_STATUS.ERROR) && (
                  <p className="text-xs text-gray-400 mt-1">
                    Verifica que HID Authentication Device Client esté corriendo
                  </p>
                )}
              </div>
            </div>

  )
}
