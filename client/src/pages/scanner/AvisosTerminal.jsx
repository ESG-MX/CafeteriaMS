import { ESTADOS } from '../../utils/conexion'

/* Lo que la terminal tiene que decir aunque nadie pregunte: que sus datos para
   operar sin red envejecieron, que no tiene ninguno, o que hay comida servida
   que la central no aceptó.
   ⚠️ Los tres AVISAN, no bloquean. Dejar a una unidad sin cobrar por un dato
   viejo es peor que el riesgo que evitaría. */
export default function AvisosTerminal({
  sinRed, estadoRed, redCaida, plantillasViejas, verPlantillas, lectorCaido, sinRespaldo,
}) {
  return (
    <>
      {/* 🚨 El diagnóstico del lector TIENE que vivir fuera de su pestaña.
          Cuando el aparato no responde, el respaldo automático saca al operador
          de la pestaña Facial — y con ella se iba el único lugar donde decía
          qué falla. Se veía como un parpadeo inexplicable: la terminal salta al
          teclado y nadie sabe por qué. Aquí queda a la vista todo el turno.
          ⚠️ Nombra las DOS cosas: que se está cobrando en modo degradado, y qué
          hay que reponer para volver al lector. */}
      {lectorCaido && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
          ⚠️ <span className="font-medium">El lector no está cobrando</span> — {lectorCaido}.
          {/* 🚨 NO prometer un respaldo que esta unidad no tiene. Decía siempre
              "mientras tanto se cobra por número" y en una unidad con SOLO el
              lector habilitado —el caso de Demo Company D hoy— eso es falso: no se puede
              cobrar de ninguna forma. Un aviso que miente sobre la salida es
              peor que no tener aviso, porque nadie va a buscar la de verdad. */}
          <span className="text-red-600">
            {sinRespaldo
              ? ' Esta unidad no tiene otro método habilitado: NO se puede cobrar hasta reponerlo.'
              : ' Mientras tanto se cobra por número de empleado.'}
          </span>
        </div>
      )}

      {/* La copia envejece: pasado el tope, alguien dado de baja seguiría comiendo */}
      {sinRed.copia && !sinRed.copiaFresca && (
        <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-sm text-amber-800">
          ⚠️ Los datos para operar sin conexión tienen {sinRed.diasDeAntiguedad} días.
          Conéctate a la red para actualizarlos.
        </div>
      )}

      {/* Las plantillas envejecen aparte de la copia: viven en su propia llave
          y solo se refrescan al usar el lector. Se avisa únicamente en la
          pestaña biométrica — en la de número no hay nada que accionar. */}
      {verPlantillas && plantillasViejas !== null && (
        <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2.5 text-sm text-amber-800">
          ⚠️ Las huellas guardadas en esta terminal tienen {plantillasViejas} días.
          Un empleado dado de baja después podría seguir cobrando. Conéctate a la red para actualizarlas.
        </div>
      )}

      {!sinRed.copia && (estadoRed === ESTADOS.sinServicio || redCaida) && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-2.5 text-sm text-red-700">
          ⚠️ Esta terminal no tiene datos para cobrar sin conexión. Hay que conectarla a la red al menos una vez.
        </div>
      )}

      {/* 🚨 Comida ya servida que la central NO aceptó al sincronizar. Sale del
          aviso solo cuando alguien la descarta: ese es el momento en que se
          entera de que ese consumo no se va a cobrar. */}
      {sinRed.casos.length > 0 && (
        <div className="mb-4 bg-red-50 border border-red-200 rounded-lg px-4 py-3 text-sm">
          <p className="font-medium text-red-800 mb-2">
            {sinRed.casos.length} cobro(s) que la central no aceptó
          </p>
          <ul className="space-y-1.5">
            {sinRed.casos.map(c => (
              <li key={c.id} className="flex items-center justify-between gap-3 text-red-700">
                <span>
                  <span className="font-mono text-xs">{c.local?.employee_number}</span>
                  {' · '}{c.local?.employee_name}
                  {' · '}{c.local?.service_name}
                  <span className="text-red-500"> — {c.motivo}</span>
                </span>
                <button onClick={() => sinRed.descartarCaso(c.id)}
                  className="text-xs border border-red-300 rounded-lg px-2 py-1 hover:bg-red-100 whitespace-nowrap">
                  Ya lo vi
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}
