import { fechaTicket } from '../../utils/formato'
import { folioVisible } from '../../utils/ticketBuilders'

/* El ticket de 80 mm. Vive fuera de la vista: `printTicket` lo levanta
   del DOM por su id, y `showTicket` lo muestra en pantalla a petición.
   ⚠️ En una unidad con `print_ticket = 0` —Demo Company A— esta es la ÚNICA
   forma de ticket que existe. */
export default function TicketTermico({ result, clientId, clientName, showTicket, muestraPrecio }) {
  // ── Ticket para impresora térmica 80mm ──
  return (
          <div id="cms-ticket" className={showTicket && result?.status === 'approved' ? 'cms-ticket-preview' : ''}>
            {result?.status === 'approved' && (
              <div style={{ fontFamily: "'Courier New', Courier, monospace", fontSize: '12pt', fontWeight: 'bold', lineHeight: '1.55', width: '100%', color: '#000' }}>

                {/* Encabezado */}
                <div style={{ textAlign: 'center', marginBottom: '6px' }}>
                  <div>================================</div>
                  <div style={{ fontSize: '13pt', letterSpacing: '1px' }}>CAFETERIAMS</div>
                  <div>================================</div>
                </div>

                {/* Datos de empresa y empleado */}
                <div style={{ margin: '4px 0' }}>
                  {[
                    ['Empresa', clientName],
                    ['Empleado', result.employee_name || '—'],
                    ['No. Emp', result.employee_number],
                  ].map(([label, value]) => (
                    <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                      <span>{label}:</span>
                      <span style={{ textAlign: 'right', maxWidth: '58%', wordBreak: 'break-all' }}>{value}</span>
                    </div>
                  ))}
                </div>

                <div style={{ margin: '5px 0' }}>--------------------------------</div>

                {/* Servicio */}
                <div style={{ display: 'flex', justifyContent: 'space-between', margin: '4px 0' }}>
                  <span>Servicio:</span>
                  <span>{result.service_name}</span>
                </div>

                {/* Precio destacado. En una dual simple NO lo lleva nadie: este ticket se puede
                    imprimir (index.css → @media print) y quien lo tenga en la mano vería el precio. */}
                {muestraPrecio && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', margin: '4px 0', fontSize: '15pt' }}>
                    <span>Precio:</span>
                    <span>${result.price?.toFixed(2)}</span>
                  </div>
                )}

                <div style={{ margin: '5px 0' }}>--------------------------------</div>

                {/* Fecha y folio */}
                <div style={{ margin: '4px 0' }}>
                  {[
                    ['Fecha', fechaTicket(result.timestamp)],
                    ['Folio', folioVisible(result, clientId)],
                  ].map(([label, value]) => (
                    <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '4px' }}>
                      <span>{label}:</span>
                      <span>{value}</span>
                    </div>
                  ))}
                  {/* Igual que el impreso: quien reciba este papel tiene que
                      saber que el cobro todavía no llega a la central. */}
                  {!result.purchase_id && (
                    <div style={{ textAlign: 'center', marginTop: '2px', fontSize: '10pt' }}>
                      Cobro sin conexion · pendiente de envio
                    </div>
                  )}
                </div>

                {/* Pie */}
                <div style={{ textAlign: 'center', marginTop: '8px' }}>
                  <div>================================</div>
                  <div style={{ fontSize: '13pt', letterSpacing: '1px' }}>¡Buen provecho!</div>
                  <div>================================</div>
                  <div style={{ marginTop: '14px' }}>&nbsp;</div>
                </div>

              </div>
            )}
          </div>
  )
}
