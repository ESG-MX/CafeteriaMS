/* En qué pestaña AMANECE el kiosco.

   🚨 Antes era `lista[0].key`, o sea el orden de `ALL_METHODS` — y ahí el número
   de empleado va primero. Consecuencia: una unidad que cobra por rostro y
   enciende el número como RESPALDO amanecía en la pestaña de teclear. Como
   nadie toca un kiosco facial, ahí se quedaba todo el día: el lector reconocía
   la cara, el aparato ponía su luz verde y en CafeteriaMS no pasaba nada.

   La regla: un método CON APARATO gana la pestaña inicial; teclear es siempre
   el respaldo. Nadie habilita un biométrico para que el kiosco amanezca en el
   teclado.
   ⚠️ La pestaña de teclear no desaparece — queda a un clic. */

/* Métodos que dependen de un dispositivo. `biometric` es la huella que compara
   el navegador; `external_device` es la terminal de red que compara sola —hoy
   por rostro, mañana quizá por huella—. Los dos tienen a alguien enfrente
   esperando que el aparato responda.
   ⚠️ Un método nuevo NO se vuelve "con aparato" solo: hay que agregarlo aquí.
   Ante la duda amanece en el respaldo, que es el fallo barato. */
const CON_APARATO = Object.freeze(['biometric', 'external_device'])

export const requiereAparato = (key) => CON_APARATO.includes(key)

/* Se respeta el ORDEN de la lista dentro de cada grupo: si una unidad tuviera
   huella y facial, manda el que `ALL_METHODS` ponga primero. Lo único que se
   altera es que teclear nunca gana. */
export function metodoInicial(lista) {
  const habilitados = (lista || []).filter(Boolean)
  if (!habilitados.length) return null
  return (habilitados.find(m => requiereAparato(m.key)) || habilitados[0]).key
}

/* ── RESPALDO AUTOMÁTICO cuando el aparato no está disponible ─────────────
   El complemento de `metodoInicial`: aquel dice que un aparato gana la pestaña
   inicial; este dice qué pasa cuando ese aparato no responde.

   🚨 Existe por el modo de falla propio del cobro por terminal externa: el
   aparato pone su luz verde, la persona se va creyendo que comió, y en CafeteriaMS no
   se registró nada. Con facial NADIE mira el kiosco —ese es el punto del
   método—, así que una pestaña muerta puede durar todo un servicio. Quedarse
   ahí no es neutral: es dejar de cobrar en silencio.

   Casos que cubre, y los tres pasan en la vida de una unidad: el puente no
   arrancó tras un reinicio de Windows, el cliente cambió la contraseña del
   aparato, o el lector se quedó sin red.

   ⚠️ NO decide la pantalla: devuelve qué método debería estar activo y si eso
   es un modo degradado, para que la terminal pueda DECIRLO. Un respaldo
   silencioso se lee como que el facial funciona y nadie repone el aparato.

   🚨 `sinRespaldo` no es un detalle: si la unidad no tiene el número de
   empleado habilitado, no hay a dónde caer y hay que anunciarlo. Sin eso la
   pantalla se quedaría en blanco culpando al aparato, cuando lo que falta es
   habilitar el respaldo en Configuración. */
export function metodoConRespaldo(lista, { metodo, aparatoListo } = {}) {
  const habilitados = (lista || []).filter(Boolean)
  const normal = { metodo, degradado: false, sinRespaldo: false }

  if (!metodo || !requiereAparato(metodo) || aparatoListo) return normal

  const respaldo = habilitados.find(m => !requiereAparato(m.key))
  return respaldo
    ? { metodo: respaldo.key, degradado: true, sinRespaldo: false }
    /* Sin respaldo se CONSERVA el método del aparato: así la pantalla sigue
       mostrando el fallo real del lector, que es lo accionable. Cambiar a nada
       dejaría la terminal en blanco. */
    : { metodo, degradado: true, sinRespaldo: true }
}

/* Qué pestañas se DIBUJAN (oct-2026, pedido de Demo Company D).

   Con terminal externa el respaldo tecleado vive DENTRO de su panel, así que
   una pestaña "Número de empleado" aparte sobra y estorba: es justo la que el
   cliente no quiere ver. El método SIGUE habilitado en la unidad —el servidor lo
   exige para aceptar el cobro del campo—; lo único que cambia es que no se
   dibuja su pestaña.
   ⚠️ Solo si NO hay huella en la unidad: el respaldo de la huella sí es saltar
   a la pestaña del número (no tiene campo en su panel) y esa pestaña tiene que
   existir. Con huella y terminal juntas, todo se dibuja como antes. */
export function pestanasVisibles(lista) {
  const habilitados = (lista || []).filter(Boolean)
  const conTerminal = habilitados.some(m => m.key === 'external_device')
  const conHuella = habilitados.some(m => m.key === 'biometric')
  if (!conTerminal || conHuella) return habilitados
  return habilitados.filter(m => m.key !== 'employee_number')
}

/* Qué métodos OFRECE la pantalla de Configuración → Cobro.

   El lector de huella USB (`biometric`) ya no se ofrece: la huella se hace con la terminal
   biométrica (Hikvision). 🚨 Pero si una unidad YA lo tiene habilitado, su tarjeta se sigue
   mostrando: sin ella nadie podría apagarlo, y el Scanner de esa unidad seguiría abriendo en
   la huella y esperando un lector que nadie usa. Oculta = no se puede ENCENDER de nuevo, no
   «se quedó encendida sin forma de apagarla». El catálogo del servidor no cambia. */
const NO_SE_OFRECE = Object.freeze(['biometric'])

export const metodosOfrecidos = (lista) =>
  (lista || []).filter(m => m && (!NO_SE_OFRECE.includes(m.key) || m.enabled))
