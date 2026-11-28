// Qué TABLEROS (uno por módulo) puede ver una sesión — lógica pura (sin React).
// Dashboard.jsx pinta las pestañas; aquí se decide cuáles.
import { canSee, modulosDeSesion } from './permissions'
import { TRANSVERSALES, pantallasDe } from './modulos'

/* Devuelve los módulos cuyo tablero se ofrece, en el orden de shared/modulos.json.

   · Unidad de UN solo módulo: ese módulo, sin más. Es lo que el dispatcher
     hacía por tipo, y no depende de qué pantallas vea el rol.
   · Unidad con VARIOS módulos: solo los módulos en los que el rol tiene alguna
     pantalla propia. El capturista de comandas de una unidad dual ve el tablero
     de hospital y NO el de comedor: sus KPI de cobro no son de su trabajo.
   · Si ninguno aplica, se devuelven todos: el tablero es transversal y esconder
     TODOS dejaría al rol sin la pantalla que sí tiene. */
export function tablerosDe(session) {
  if (!session) return []
  const delaUnidad = modulosDeSesion(session)
  if (delaUnidad.length <= 1) return delaUnidad

  const propios = delaUnidad.filter(modulo =>
    [...pantallasDe([modulo])]
      .filter(f => !TRANSVERSALES.includes(f))
      .some(f => canSee(session, f)))

  return propios.length ? propios : delaUnidad
}
