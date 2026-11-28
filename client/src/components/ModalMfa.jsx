import { useState, useEffect } from 'react'
import api from '../api'
import useCerrarConEsc from '../hooks/useCerrarConEsc'

// Los códigos de respaldo se muestran UNA vez: después solo existen hasheados.
function Codigos({ codigos, onClose }) {
  const texto = codigos.join('\n')
  const copiar = () => navigator.clipboard?.writeText(texto)
  const bajar = () => {
    const url = URL.createObjectURL(new Blob([texto], { type: 'text/plain' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'cms-codigos-respaldo.txt' })
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4">
        <p className="text-sm font-semibold text-amber-900">Guárdalos ahora</p>
        <p className="text-xs text-amber-800 mt-1">
          No se vuelven a mostrar. Son tu única entrada si pierdes el teléfono.
        </p>
      </div>

      {/* El color va explícito en cada uno: son lo único que el usuario TIENE
          que poder leer, y no deben depender de dónde se monte el modal. */}
      <div className="grid grid-cols-2 gap-2 mb-4">
        {codigos.map(c => (
          <code key={c}
            className="bg-gray-50 border rounded-lg px-2 py-1.5 text-sm text-center font-mono text-gray-900 tracking-wide">
            {c}
          </code>
        ))}
      </div>

      <div className="flex gap-2">
        <button onClick={copiar} className="flex-1 border rounded-lg py-2 text-sm text-gray-700 hover:bg-gray-50">Copiar</button>
        <button onClick={bajar} className="flex-1 border rounded-lg py-2 text-sm text-gray-700 hover:bg-gray-50">Descargar</button>
      </div>
      <button onClick={onClose} className="w-full bg-primary text-white rounded-lg py-2 text-sm mt-2">
        Ya los guardé
      </button>
    </div>
  )
}

export default function ModalMfa({ onClose }) {
  const [estado, setEstado]   = useState(null)   // null = todavía no se sabe
  const [paso, setPaso]       = useState('estado')
  const [enroll, setEnroll]   = useState(null)
  const [codigo, setCodigo]   = useState('')
  const [password, setPassword] = useState('')
  const [codigos, setCodigos] = useState(null)
  const [error, setError]     = useState('')
  const [busy, setBusy]       = useState(false)
  // Esc cierra, salvo mientras se trabaja o se muestran los códigos de respaldo: no se vuelven a mostrar y un Esc suelto los perdería
  useCerrarConEsc(onClose, !busy && paso !== 'codigos')

  const cargar = () => api.get('/auth/mfa').then(r => setEstado(r.data)).catch(e => setError(msg(e)))
  useEffect(() => { cargar() }, [])

  const msg = (e) => e.response?.data?.error || 'Algo salió mal'
  const correr = async (fn) => {
    setError(''); setBusy(true)
    try { await fn() } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }

  const iniciar = () => correr(async () => {
    const { data } = await api.post('/auth/mfa/enroll')
    setEnroll(data); setPaso('qr')
  })

  const confirmar = () => correr(async () => {
    const { data } = await api.post('/auth/mfa/confirm', { codigo })
    setCodigos(data.codigos); setPaso('codigos')
  })

  const desactivar = () => correr(async () => {
    await api.post('/auth/mfa/disable', { password })
    setPassword(''); setPaso('estado'); await cargar()
  })

  const reponer = () => correr(async () => {
    const { data } = await api.post('/auth/mfa/recovery-codes', { password })
    setPassword(''); setCodigos(data.codigos); setPaso('codigos')
  })

  const cerrar = async () => { setPaso('estado'); setCodigos(null); await cargar() }

  return (
    /* 🚨 `text-gray-800` explícito: el modal se monta DENTRO de la barra lateral,
       que es navy con texto blanco, así que todo lo que no fije su color lo
       hereda — los códigos de respaldo y el secreto salían invisibles. */
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4 text-gray-800">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-gray-800">Verificación en dos pasos</h2>
          <button onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:bg-gray-100">✕</button>
        </div>

        {error && (
          <div className="text-red-600 text-xs bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 mb-4">{error}</div>
        )}

        {estado === null ? (
          <p className="text-sm text-gray-400 py-6 text-center">Cargando...</p>

        ) : paso === 'codigos' ? (
          <Codigos codigos={codigos} onClose={cerrar} />

        ) : paso === 'qr' ? (
          <div>
            <p className="text-sm text-gray-600 mb-4">
              Escanea el código con Microsoft Authenticator, Google Authenticator o la app que uses.
            </p>
            <img src={enroll.qr} alt="Código QR" className="w-52 h-52 mx-auto border rounded-xl p-2"/>

            <details className="mt-3">
              <summary className="text-xs text-gray-500 cursor-pointer">No puedo escanear</summary>
              <code className="block bg-gray-50 border rounded-lg px-3 py-2 text-xs mt-2 break-all font-mono text-gray-900">
                {enroll.secreto}
              </code>
            </details>

            <label className="text-xs text-gray-600 block mt-4 mb-1">
              Escribe el código que muestra la app
            </label>
            <input value={codigo} onChange={e => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric" placeholder="000000" autoFocus
              className="w-full border rounded-lg px-3 py-2 text-xl tracking-[0.3em] text-center font-mono text-gray-900"/>

            <button onClick={confirmar} disabled={busy || codigo.length !== 6}
              className="w-full bg-primary text-white rounded-lg py-2.5 text-sm mt-4 disabled:opacity-50">
              {busy ? 'Verificando...' : 'Activar'}
            </button>
            <p className="text-[11px] text-gray-400 mt-2 text-center">
              Se activa hasta que el código coincida.
            </p>
          </div>

        ) : estado.enabled ? (
          <div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 mb-4">
              <p className="text-sm font-semibold text-emerald-900">Activa</p>
              <p className="text-xs text-emerald-800 mt-0.5">
                Te quedan {estado.codigos_restantes} códigos de respaldo.
              </p>
            </div>

            {estado.codigos_restantes <= 2 && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mb-3">
                Te quedan pocos. Conviene reponerlos.
              </p>
            )}

            <label className="text-xs text-gray-600 block mb-1">Tu contraseña</label>
            <input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-sm text-gray-900"/>

            <button onClick={reponer} disabled={busy || !password}
              className="w-full border rounded-lg py-2 text-sm mt-3 text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              Generar códigos de respaldo nuevos
            </button>
            <button onClick={desactivar} disabled={busy || !password}
              className="w-full text-red-600 border border-red-200 rounded-lg py-2 text-sm mt-2 hover:bg-red-50 disabled:opacity-50">
              Desactivar verificación en dos pasos
            </button>
          </div>

        ) : (
          <div>
            <p className="text-sm text-gray-600 mb-4">
              Agrega un segundo paso al iniciar sesión: además de tu contraseña, un código de
              tu teléfono que cambia cada 30 segundos.
            </p>
            <button onClick={iniciar} disabled={busy}
              className="w-full bg-primary text-white rounded-lg py-2.5 text-sm disabled:opacity-50">
              {busy ? 'Preparando...' : 'Activar'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
