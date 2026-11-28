// URL del WebSocket del servidor. Estaba copiada byte a byte en Dashboard.jsx
// y Cocina.jsx, con 3 puntos de uso.
export function getWsUrl() {
  const apiUrl = import.meta.env.VITE_API_URL
  if (apiUrl) return apiUrl.replace(/^http/, 'ws').replace(/\/api$/, '')
  return `${window.location.protocol.replace('http', 'ws')}//${window.location.host}`
}

/* 🔒 El servidor solo manda avisos a quien se autentica con su token de SESIÓN en el
   primer mensaje (no en la URL: las URL quedan en bitácoras). Se llama en `onopen`.
   Se lee de localStorage en cada conexión, no al montar: la renovación de sesión
   guarda ahí el token nuevo y el socket se reconecta cuando vence el anterior. */
export function autenticarWs(ws) {
  try {
    const { token } = JSON.parse(localStorage.getItem('cms_session') || '{}')
    if (token) ws.send(JSON.stringify({ type: 'auth', token }))
  } catch { /* sin token el servidor cierra el socket; el cliente reconecta */ }
}
