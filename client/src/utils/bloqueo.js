/* Lo que el lector registra mientras CafeteriaMS NO está a la vista NO se cobra.

   🔑 Decisión de negocio (Juan, 25-sep-2026): quien AUTORIZA la comida es la
   persona que opera CafeteriaMS; el lector solo registra quién es. Con el equipo
   bloqueado —o Edge minimizado o tapado— nadie está viendo CafeteriaMS, así que nadie
   pudo autorizar nada: aunque el lector dé luz verde, no se sirvió comida y no
   se cobra. La regla es "si CafeteriaMS no está a la vista, no se cobra".

   🔑 Se decide con la VISIBILIDAD de la página (`document.hidden`), medida en la
   laptop de pruebas el 25-sep: Win+L → hidden, desbloquear → visible, y lo
   mismo al minimizar. Sin permisos ni instalador, y sin tocar el puente.

   🚨 NO se comparan relojes. El del lector va a mano (~14 s adelantado el
   25-sep) y cambia: decidir por la hora del evento contra la del kiosco
   omitiría cobros legítimos justo después de desbloquear. En su lugar:
   - Mientras la página está oculta, cada tanda que llega se OMITE entera.
   - Al volver a verse, la PRIMERA tanda que se pide (la de CORTE) trae lo que
     el lector acumuló hasta ese instante —ocurrió con CafeteriaMS oculto— y también se
     omite. De ahí en adelante se cobra normal.
   - Si la tanda de corte llegó LLENA (el tope del puente), puede haber más de
     lo acumulado detrás: el corte sigue hasta una tanda que no llegue llena.
   - Una tanda pedida con la página visible pero que se ocultó a medio camino
     también se omite: su resultado ya no lo vería nadie.

   ⚠️ La tanda de corte se pide al instante de volver a verse, así que lo que
   pase justo en ese segundo puede caer en ella. Si la persona sigue enfrente,
   su siguiente lectura (~3 s) ya se cobra.

   Ver COBRO-FACIAL.md → Lo registrado con CafeteriaMS oculto no se cobra. */

/* Lo más que el puente entrega en una llamada (`MAX_PAGINAS × MAX_POR_PAGINA`
   en puente-lector/isapi.js). Hay prueba de cableado que lo compara. */
export const TOPE_TANDA_PUENTE = 150

export const LLAVE_CORTE = 'cms_corte_lector'

/* Estado inicial. Arranca con corte pendiente si la página abre oculta o si la
   pestaña se recargó (F5) antes de terminar un corte. */
export const visibilidadInicial = ({ oculto = false, marca = false } = {}) =>
  ({ gen: 0, pendiente: Boolean(oculto || marca) })

/* La página dejó de verse: todo lo que llegue desde aquí se omite, y al volver
   hará falta una tanda de corte. `gen` delata un ocultamiento a medio pedido. */
export const alOcultar = (v) => ({ gen: v.gen + 1, pendiente: true })

/* Lo que hay que recordar al PEDIR una tanda, para juzgarla al recibirla. */
export const fotoAlPedir = (v, oculto) => ({ gen: v.gen, pendiente: v.pendiente, oculto: Boolean(oculto) })

/* ¿Se omite esta tanda? Devuelve también cómo queda el estado. */
export function juzgarTanda(v, foto, { ocultoAhora = false, tamano = 0 } = {}) {
  /* Oculta al pedir, oculta ahora, o se ocultó en medio: nadie la vería. */
  if (foto.oculto || ocultoAhora || v.gen !== foto.gen) return { omitir: true, visibilidad: v }
  /* Tanda de CORTE: trae lo acumulado mientras CafeteriaMS estuvo oculto. */
  if (foto.pendiente) {
    return { omitir: true, visibilidad: { ...v, pendiente: tamano >= TOPE_TANDA_PUENTE }, corte: true }
  }
  return { omitir: false, visibilidad: v }
}

/* La marca que sobrevive a un F5 hecho antes de terminar el corte. Sin ella,
   recargar justo al desbloquear retomaría el cursor guardado y cobraría lo
   registrado con el equipo bloqueado. `sessionStorage`, igual que el cursor. */
const almacen = () => { try { return globalThis.sessionStorage } catch { return undefined } }
export function marcarCorte(storage = almacen()) { try { storage?.setItem(LLAVE_CORTE, '1') } catch { /* sin almacén */ } }
export function quitarCorte(storage = almacen()) { try { storage?.removeItem(LLAVE_CORTE) } catch { /* sin almacén */ } }
export function hayCorte(storage = almacen()) { try { return storage?.getItem(LLAVE_CORTE) === '1' } catch { return false } }
