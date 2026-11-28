import { useCallback, useEffect, useState } from 'react'
import { printTicket, connect as qzConnect, onQZStatusChange } from '../utils/printer'
import { folioLocal } from '../utils/ticketBuilders'
import { LOGO_TERMICO } from '../utils/logoTermico'

/* Todo lo de imprimir el ticket del cobro: conexión a QZ Tray, su badge, el
   armado de los datos y la auto-impresión al aprobarse. Salió de `Scanner.jsx`
   porque no es cobro — es lo que pasa DESPUÉS, y mezclado ahí eran 80 líneas
   entre la lógica que sí decide si alguien come.
   Ver COBRO-FACIAL.md → Prerrequisito: partir el Scanner. */

const QZ_BADGE = {
  checking: { color: 'bg-gray-100 text-gray-500 border-gray-300', icon: '⏳', label: 'QZ Tray: verificando...' },
  connected: { color: 'bg-green-50 text-green-700 border-green-300', icon: '🖨️', label: 'QZ Tray conectado' },
  printed: { color: 'bg-green-50 text-green-700 border-green-300', icon: '✅', label: 'Ticket impreso (QZ)' },
  unavailable: { color: 'bg-amber-50 text-amber-700 border-amber-300', icon: '⚠️', label: 'QZ Tray no disponible — usando diálogo' },
  'print-error': { color: 'bg-red-50 text-red-700 border-red-300', icon: '❌', label: 'Error QZ Tray — usando diálogo' },
  fallback: { color: 'bg-amber-50 text-amber-700 border-amber-300', icon: '🖥️', label: 'Imprimiendo con diálogo del navegador' },
  disconnected: { color: 'bg-gray-100 text-gray-500 border-gray-300', icon: '○', label: 'QZ Tray desconectado' },
}

export default function useImpresionTicket({
  result, clientId, clientName, imprimeTicket, silentPrint, ocultaPrecio,
}) {
  const [qzStatus, setQzStatus] = useState('checking')
  const [qzDetail, setQzDetail] = useState('')

  /* ⚠️ `imprimeTicket` arranca en null = todavía no se sabe. Con `false` de
     default se conectaba a QZ y se avisaba de él en una unidad que no imprime
     —Demo Company A—; con null no se toca nada hasta saberlo. */
  useEffect(() => {
    const unsub = onQZStatusChange((status, detail) => {
      setQzStatus(status)
      setQzDetail(detail || '')
    })
    if (imprimeTicket) qzConnect()
    return unsub
  }, [imprimeTicket])

  const datosTicket = useCallback(() => ({
    clientName,
    employeeName: result?.employee_name,
    employeeNumber: result?.employee_number,
    serviceName: result?.service_name,
    price: result?.price,
    timestamp: result?.timestamp,
    purchaseId: result?.purchase_id,
    // Sin folio de central, el ticket lleva la referencia local (regla 4)
    folio: result?.local ? folioLocal(clientId, result?.clave) : undefined,
    /* El precio se OMITE salvo que se sepa que la unidad sí lo lleva (`=== false`): mientras no se sabe
       (sin red y sin copia con `unidad`) se omite, decisión del cliente. */
    ocultarPrecio: ocultaPrecio !== false,
    // Logo monocromático embebido (data URI, ~480 px): QZ Tray no tiene que descargar nada ni decodificar
    // el PNG original de 4500 px al imprimir. Ver utils/logoTermico.js.
    logoUrl: LOGO_TERMICO,
  }), [result, clientId, clientName, ocultaPrecio])

  // Auto-imprimir cuando se aprueba un cobro
  useEffect(() => {
    if (result?.status === 'approved' && imprimeTicket) {
      setTimeout(() => printTicket(datosTicket(), { silent: silentPrint }), 400)
    }
  }, [result, imprimeTicket])   // eslint-disable-line react-hooks/exhaustive-deps

  const reimprimir = useCallback(() => {
    if (!result || !imprimeTicket) return
    printTicket(datosTicket(), { silent: silentPrint })
  }, [result, imprimeTicket, silentPrint, datosTicket])

  return {
    qzStatus, qzDetail,
    badge: QZ_BADGE[qzStatus] ?? QZ_BADGE.checking,
    datosTicket, reimprimir,
  }
}
