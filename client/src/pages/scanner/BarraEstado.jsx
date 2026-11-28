import { ESTADOS } from '../../utils/conexion'
import { VERSION } from '../../utils/actualizacion'

/* Los distintivos de la esquina del Scanner: qué tan bien está el enlace, si
   hay cobros que solo existen en esta máquina, qué versión corre y cómo está
   la impresión. Cada uno responde una pregunta que alguien parado enfrente
   necesita poder contestar sin abrir nada. */
export default function BarraEstado({ redCaida, estadoRed, sinRed, imprimeTicket, qzDetail, badge }) {
  /* Enlace con la central: permanente, no solo tras un fallo. El rojo del
     último cobro manda sobre el sondeo — es más reciente y más concreto que
     una sonda de hace 20 segundos. */
  const caido = redCaida || estadoRed === ESTADOS.sinServicio
  const lento = !caido && estadoRed === ESTADOS.degradado

  return (
    <>
      {(caido || lento) && (
        <div className={`mt-1 flex items-center gap-1.5 text-xs border rounded-full px-2.5 py-1 whitespace-nowrap
          ${caido ? 'bg-red-50 text-red-700 border-red-300'
            : 'bg-amber-50 text-amber-700 border-amber-300'}`}
          title={caido
            ? 'No se alcanza la central. Los cobros no se están registrando — avisa a sistemas.'
            : 'La central responde lento. Los cobros pueden tardar o no confirmarse.'}>
          <span>📡</span>
          <span className="hidden sm:inline">
            {caido ? 'Sin conexión con la central' : 'Red lenta'}
          </span>
        </div>
      )}

      {/* ⚠️ Solo cuando hay algo que perder: un aviso permanente que el cajero
          no puede accionar deja de leerse. */}
      {sinRed.persistente === false && sinRed.cuenta.pendientes > 0 && (
        <div className="mt-1 flex items-center gap-1.5 text-xs border rounded-full px-2.5 py-1 whitespace-nowrap bg-red-50 text-red-700 border-red-300"
          title="El navegador no garantiza guardar estos cobros. No limpies los datos del sitio y conéctate a la red en cuanto puedas.">
          <span>⚠️</span>
          <span>Almacenamiento sin garantía</span>
        </div>
      )}

      {/* 🚨 Cuántos cobros existen SOLO en esta máquina. Sin este número, una
          tarde sin enlace se ve igual que una tarde normal, y nadie sabe qué se
          perdería si se apaga el kiosco. */}
      {sinRed.cuenta.pendientes > 0 && (
        <div className="mt-1 flex items-center gap-1.5 text-xs border rounded-full px-2.5 py-1 whitespace-nowrap bg-amber-50 text-amber-700 border-amber-300"
          title="Cobros guardados en esta terminal que aún no llegan a la central. No apagues el equipo.">
          <span>📥</span>
          <span>{sinRed.cuenta.pendientes} por enviar</span>
        </div>
      )}

      {/* La versión, en gris: un kiosco clavado en un bundle viejo es
          invisible, y quien se pare enfrente puede leerla */}
      <div className="mt-1 text-[10px] text-gray-400 select-none" title="Versión instalada en esta terminal">
        v{VERSION}
      </div>

      {/* Badge estado impresión — solo si la unidad entrega ticket */}
      {imprimeTicket && (
        <div
          title={qzDetail || badge.label}
          className={`mt-1 flex items-center gap-1.5 text-xs border rounded-full px-2.5 py-1 cursor-default select-none whitespace-nowrap ${badge.color}`}
        >
          <span>{badge.icon}</span>
          <span className="hidden sm:inline">{badge.label}</span>
        </div>
      )}
    </>
  )
}
