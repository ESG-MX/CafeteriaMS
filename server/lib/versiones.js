// ─────────────────────────────────────────────────────────────────────────
// ¿QUÉ TERMINAL SE QUEDÓ ATRASADA?
//
// 🚨 Con service worker, un kiosco puede seguir sirviendo un bundle viejo
// indefinidamente y NADIE se entera: la app abre, cobra y se ve normal. Antes
// eso solo se descubría yendo a la máquina.
//
// No hace falta que el servidor sepa cuál es "la buena": basta con recordar la
// versión MÁS NUEVA que haya reportado cualquier terminal. Si una reporta algo
// anterior, es que no tomó el despliegue. Se recalibra sola en cada arranque,
// que es justo cuando acaba de haber uno.
//
// Solo avisa: no bloquea ni cambia comportamiento. El worker ya se actualiza
// solo; esto es para poder VERLO sin ir al sitio.
// ─────────────────────────────────────────────────────────────────────────

// El sello es 'AAAA-MM-DD HH:MM', así que comparar como texto ordena bien.
let masNueva = null

/* Devuelve `null` si va al día, o la versión vigente si esta terminal quedó
   atrás. `unidad` solo sirve para poder nombrarla en el aviso. */
function reportar(version, unidad) {
  const v = typeof version === 'string' ? version.trim().slice(0, 32) : ''
  if (!v) return null

  if (!masNueva || v > masNueva) { masNueva = v; return null }
  if (v === masNueva) return null

  console.warn(`⚠️  Terminal desactualizada (unidad ${unidad ?? '?'}): tiene ${v}, ya hay ${masNueva}`)
  return masNueva
}

// Para las pruebas: cada caso arranca sin memoria de las anteriores.
const olvidar = () => { masNueva = null }

module.exports = { reportar, olvidar }
