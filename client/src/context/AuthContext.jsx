import { createContext, useContext, useState, useEffect, useRef } from 'react'
import api from '../api'
import { esperaDe } from '../utils/reintento'
import { esFalloDeRed } from '../utils/conexion'

const AuthContext = createContext(null)

const SESSION_KEY = 'cms_session'
const IDLE_MS  = 30 * 60 * 1000   // 30 min de inactividad → cierra sesión
const RENEW_MS =  5 * 60 * 1000   // renueva el token, a lo más, cada 5 min

export function AuthProvider({ children }) {
  const [session, setSession] = useState(() => {
    try {
      const stored = localStorage.getItem(SESSION_KEY)
      return stored ? JSON.parse(stored) : null
    } catch { return null }
  })

  const login = (data) => {
    localStorage.setItem(SESSION_KEY, JSON.stringify(data))
    setSession(data)
  }

  const logout = () => {
    // Avisar al servidor para registrar la salida en la bitácora. Se manda el
    // token EXPLÍCITO antes de borrar la sesión (evita la carrera con el
    // interceptor). Fire-and-forget: si falla, se cierra sesión igual.
    try {
      const token = JSON.parse(localStorage.getItem(SESSION_KEY) || '{}')?.token
      if (token) api.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {})
    } catch {}
    localStorage.removeItem(SESSION_KEY)
    setSession(null)
  }

  // Reemplaza solo el token en la sesión tras una renovación (localStorage + estado)
  // Refresca la sesión tras una renovación. Recibe el payload completo de
  // /auth/renew (no solo el token) para que banderas de la unidad que pueden
  // cambiar en caliente —p. ej. `manages_diets`— se actualicen sin re-login.
  const refreshSession = (data) => {
    /* 🚨 El token nuevo se escribe AQUÍ, síncrono. El interceptor de api.js lee
       el token de localStorage en cada petición, y la escritura de abajo vive
       dentro del actualizador de React, que puede correr después. Con
       `renovarAhora` la petición siguiente sale justo tras esta llamada: sin
       esto podría salir con el token viejo y recibir el 401 que se quería evitar. */
    try {
      const actual = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
      if (actual) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...actual, ...data }))
    } catch {}
    setSession(prev => {
      if (!prev) return prev
      const next = { ...prev, ...data }
      localStorage.setItem(SESSION_KEY, JSON.stringify(next))
      return next
    })
  }

  /* Pantallas-TABLERO montadas (ver useKeepAlive). Es un contador y no un
     booleano para que dos montajes solapados no se apaguen entre sí. */
  const [tableros, setTableros] = useState(0)
  const registrarTablero = () => {
    setTableros(n => n + 1)
    return () => setTableros(n => n - 1)
  }

  const lastRenew = useRef(0)
  const reintento = useRef(0)          // fallos seguidos de renovación
  const reintentoTimer = useRef(null)

  /* 🚨 Antes esto era un `.catch(() => {})`. Sin red la renovación se perdía y
     NO se reintentaba: el token seguía envejeciendo y a los 30 min moría. Al
     volver el enlace, el cajero acababa en el Login —que necesita servidor— en
     vez de cobrando. Reintentando, cualquier parpadeo de conexión refresca el
     token antes de que caduque. */
  const renovar = () => {
    clearTimeout(reintentoTimer.current)
    lastRenew.current = Date.now()     // acota los intentos por actividad
    // Devuelve la promesa para que `renovarAhora` pueda esperarla; nunca rechaza.
    return api.post('/auth/renew')
      .then(r => {
        reintento.current = 0
        if (r.data?.token) refreshSession(r.data)
      })
      .catch(e => {
        /* Un 401 significa sesión revocada o token ya vencido: el interceptor
           de api.js cierra sesión y no hay nada que reintentar. Reintentarlo
           sería pelear contra la revocación, que es justo lo que /renew existe
           para hacer cumplir. */
        if (!esFalloDeRed(e)) return
        reintentoTimer.current = setTimeout(renovar, esperaDe(reintento.current++))
      })
  }

  // Al cerrar sesión no debe quedar un reintento vivo apuntando a la anterior
  useEffect(() => () => clearTimeout(reintentoTimer.current), [])

  // ── Sesión deslizante + auto-logout por inactividad ──────────────
  // Mientras haya actividad REAL del usuario, el token se renueva (se desliza).
  // Tras IDLE_MS sin actividad, se cierra sesión; además el token caduca solo
  // en el servidor (30 min) y cualquier petición posterior da 401 → logout.
  // El polling de fondo NO cuenta como actividad (no dispara estos eventos).
  useEffect(() => {
    if (!session?.token) return
    let idleTimer

    const resetIdle = () => {
      clearTimeout(idleTimer)
      // Un tablero se lee, no se toca: cerrarlo por inactividad lo apaga a media
      // jornada y se lleva la auto-impresión con él.
      if (!tableros) idleTimer = setTimeout(logout, IDLE_MS)
    }
    const onActivity = () => {
      resetIdle()
      if (Date.now() - lastRenew.current > RENEW_MS) renovar()
    }

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll']
    events.forEach(e => window.addEventListener(e, onActivity, { passive: true }))
    resetIdle()
    return () => {
      clearTimeout(idleTimer)
      events.forEach(e => window.removeEventListener(e, onActivity))
    }
  }, [session?.token, tableros])

  /* 🚨 Quitar el cierre local NO basta: el token caduca en el SERVIDOR a los 30
     min y el siguiente poll daría 401 → el tablero se apagaría igual, por otra
     puerta. Renovando solo también sigue viva la revocación (≤5 min). */
  useEffect(() => {
    if (!tableros || !session?.token) return
    const id = setInterval(renovar, RENEW_MS)
    return () => clearInterval(id)
  }, [tableros, session?.token])

  return (
    // `refreshSession` lo usa el cambio de contraseña para guardar el token nuevo.
    // `renovarAhora`: lo usa el cobro sin red para renovar ANTES de subir la cola.
    <AuthContext.Provider value={{ session, login, logout, refreshSession, registrarTablero, renovarAhora: renovar }}>
      {children}
    </AuthContext.Provider>
  )
}

/**
 * Marca la pantalla como TABLERO: se mantiene viva mientras esté montada, en vez
 * de cerrarse por inactividad. Es para KIOSCOS (Cocina), donde nadie toca la
 * máquina y cerrar la sesión apaga lo único que hace.
 * `activo` permite condicionarlo al rol: en la misma pantalla, una cuenta
 * nominal debe seguir cerrando normal.
 */
export function useKeepAlive(activo = true) {
  const { registrarTablero } = useContext(AuthContext) || {}
  useEffect(() => {
    if (activo && registrarTablero) return registrarTablero()
  }, [activo])
}

export const useAuth = () => useContext(AuthContext)

// ── Permisos ──────────────────────────────────────────────────────
// La lógica vive en permissions.js (módulo PURO, sin React) para poder
// probarse en Node. Se re-exporta aquí para no cambiar los imports del
// resto de la app: sigue siendo `from '../context/AuthContext'`.
export { F, ROLES, can, canSee } from './permissions'
