import { useState, useEffect, useRef } from 'react'
import api from '../api'
import useClients from '../hooks/useClients'
import { useAuth } from '../context/AuthContext'
import { M, tiene } from '../context/modulos'
import { iconosDe } from '../utils/tipoUnidad'

// ── Paso (solo super_admin): elegir empresa de contexto, con buscador ──
function StepSelectCompany({ onSelect, onBack }) {
  const [q, setQ]             = useState('')
  const inputRef = useRef(null)

  // Sin sesión todavía: el listado es público y ya viene filtrado a las activas
  const { clients } = useClients()

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 50)
  }, [])

  const filtered = clients.filter(c =>
    c.name.toLowerCase().includes(q.trim().toLowerCase())
  )

  return (
    <div className="w-full max-w-sm">
      <p className="text-gray-400 text-xs uppercase tracking-widest mb-3 font-medium">
        Selecciona la empresa
      </p>

      <input
        ref={inputRef}
        value={q}
        onChange={e => setQ(e.target.value)}
        placeholder="Buscar empresa..."
        className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 text-sm
          placeholder-gray-400 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all mb-3"
      />

      <div className="max-h-72 overflow-auto flex flex-col gap-1.5 pr-1">
        {filtered.length === 0 ? (
          <div className="text-gray-400 text-sm text-center py-6">Sin coincidencias</div>
        ) : filtered.map(c => (
          <button key={c.id} onClick={() => onSelect(c)}
            className="flex items-center justify-between gap-2 bg-gray-50 hover:bg-gray-100 border border-gray-200
              rounded-xl px-4 py-2.5 text-left transition-colors group">
            <span className="text-gray-800 text-sm font-medium">{c.name}</span>
            <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0
              ${tiene(c.type, M.HOSPITAL) ? 'bg-blue-100 text-blue-600' : 'bg-gray-100 text-gray-500'}`}>
              {iconosDe(c.type)}
            </span>
          </button>
        ))}
      </div>

      <button type="button" onClick={onBack}
        className="text-gray-400 hover:text-primary transition-colors text-xs font-medium mt-4">
        ← Volver
      </button>
    </div>
  )
}

// ── Paso 1: credenciales ──────────────────────────────────────────
function StepCredentials({ username, password, setUsername, setPassword, error, loading, onSubmit, sso }) {
  return (
    <form onSubmit={onSubmit} className="w-full max-w-sm">
      <p className="text-gray-400 text-xs uppercase tracking-widest mb-5 font-medium">
        Inicia sesión
      </p>

      <div className="flex flex-col gap-3">
        <div>
          <label className="text-gray-500 text-xs font-medium block mb-1.5 uppercase tracking-wider">Usuario</label>
          <input value={username} onChange={e => setUsername(e.target.value)}
            placeholder="Ingresa tu usuario" autoComplete="username" autoFocus
            className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 text-sm
              placeholder-gray-400 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"/>
        </div>
        <div>
          <label className="text-gray-500 text-xs font-medium block mb-1.5 uppercase tracking-wider">Contraseña</label>
          <input type="password" value={password} onChange={e => setPassword(e.target.value)}
            placeholder="••••••••" autoComplete="current-password"
            className="w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-2.5 text-gray-800 text-sm
              placeholder-gray-400 focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"/>
        </div>

        {error && (
          <div className="text-red-600 text-xs bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 flex items-center gap-2">
            <svg className="w-3.5 h-3.5 shrink-0" fill="currentColor" viewBox="0 0 20 20">
              <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7 4a1 1 0 11-2 0 1 1 0 012 0zm-1-9a1 1 0 00-1 1v4a1 1 0 102 0V6a1 1 0 00-1-1z" clipRule="evenodd"/>
            </svg>
            {error}
          </div>
        )}

        <button type="submit" disabled={loading}
          className="w-full bg-primary hover:bg-primary-500 active:bg-primary-600 text-white font-semibold py-2.5 rounded-xl text-sm transition-colors disabled:opacity-50 mt-1 shadow-lg shadow-primary/30">
          {loading ? 'Verificando...' : 'Iniciar sesión →'}
        </button>

        {/* Enlace discreto y no botón con divisor: el formulario queda igual
            para los clientes, que no tienen cuenta del tenant. */}
        {sso && (
          <a href="/api/auth/sso/start"
            className="text-gray-400 hover:text-primary transition-colors text-xs font-medium text-center mt-1">
            Personal del operador: iniciar sesión con Microsoft
          </a>
        )}
      </div>
    </form>
  )
}

// ── Paso: segundo factor ──────────────────────────────────────────
function StepOtp({ error, loading, onSubmit, onBack }) {
  const [codigo, setCodigo] = useState('')
  const [respaldo, setRespaldo] = useState(false)
  const ref = useRef(null)

  useEffect(() => { setTimeout(() => ref.current?.focus(), 50) }, [respaldo])

  // Con 6 dígitos se envía solo: es lo que la app muestra y no hay nada más que decidir.
  const cambiar = (v) => {
    const limpio = respaldo ? v.toUpperCase() : v.replace(/\D/g, '').slice(0, 6)
    setCodigo(limpio)
    if (!respaldo && limpio.length === 6) onSubmit(limpio)
  }

  return (
    <form onSubmit={e => { e.preventDefault(); onSubmit(codigo) }} className="w-full max-w-sm">
      <p className="text-gray-400 text-xs uppercase tracking-widest mb-2 font-medium">Verificación</p>
      <p className="text-gray-500 text-sm mb-5">
        {respaldo ? 'Escribe uno de tus códigos de respaldo.' : 'Escribe el código de tu app autenticadora.'}
      </p>

      <input ref={ref} value={codigo} onChange={e => cambiar(e.target.value)}
        inputMode={respaldo ? 'text' : 'numeric'} autoComplete="one-time-code"
        maxLength={respaldo ? 12 : 6}
        placeholder={respaldo ? 'XXXXX-XXXXX' : '000000'}
        className={`w-full bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-gray-800
          focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all
          ${respaldo ? 'text-base tracking-widest' : 'text-2xl tracking-[0.4em] text-center font-mono'}`}/>

      {error && (
        <div className="text-red-600 text-xs bg-red-50 border border-red-200 rounded-xl px-4 py-2.5 mt-3">
          {error}
        </div>
      )}

      <button type="submit" disabled={loading || !codigo}
        className="w-full bg-primary hover:bg-primary-500 text-white font-semibold py-2.5 rounded-xl text-sm
          transition-colors disabled:opacity-50 mt-4 shadow-lg shadow-primary/30">
        {loading ? 'Verificando...' : 'Verificar →'}
      </button>

      <div className="flex items-center justify-between mt-4">
        <button type="button" onClick={onBack}
          className="text-gray-400 hover:text-primary transition-colors text-xs font-medium">← Volver</button>
        <button type="button" onClick={() => { setRespaldo(!respaldo); setCodigo('') }}
          className="text-gray-400 hover:text-primary transition-colors text-xs font-medium">
          {respaldo ? 'Usar la app' : '¿Perdiste el teléfono?'}
        </button>
      </div>
    </form>
  )
}

// ── Login principal ───────────────────────────────────────────────
export default function Login() {
  const { login } = useAuth()
  const [step, setStep]         = useState('credentials') // credentials | company | otp
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError]       = useState('')
  const [loading, setLoading]   = useState(false)
  // La empresa elegida se guarda para mandarla junto con el código: así el
  // admin con segundo factor no da un viaje extra ni teclea la contraseña otra vez.
  const [empresa, setEmpresa]   = useState(null)
  const [sso, setSso]           = useState(false)
  const [ticket, setTicket]     = useState(null)

  useEffect(() => { api.get('/auth/sso/config').then(r => setSso(r.data.enabled)).catch(() => {}) }, [])

  /* Vuelta del SSO: el ticket llega en el fragmento (#), que no viaja al
     servidor. Se canjea y se limpia de la barra para que no quede en el historial. */
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1))
    const t = h.get('sso_ticket')
    const err = h.get('sso_error')
    if (!t && !err) return
    window.history.replaceState({}, '', window.location.pathname)
    if (err) return setError(err)
    setTicket(t)
    canjear(t)
  }, [])

  const canjear = async (t, client_id) => {
    setLoading(true); setError('')
    try {
      const { data } = await api.post('/auth/sso/exchange', { ticket: t, client_id })
      if (data.need_company) setStep('company')
      else login(data)
    } catch (e) {
      setError(e.response?.data?.error || 'No se pudo completar el inicio de sesión')
      setStep('credentials'); setTicket(null)
    } finally { setLoading(false) }
  }

  // Guarda de reentrada: evita que un doble-clic (p. ej. en la tarjeta de
  // empresa) dispare dos logins → dos registros en la bitácora. El ref se
  // actualiza de forma síncrona, así atrapa el segundo clic aunque el estado
  // `loading` todavía no se haya re-renderizado.
  const submitting = useRef(false)

  // Envía credenciales (+ empresa y/o código si ya se tienen)
  const doLogin = async (client_id, otp) => {
    if (submitting.current) return
    submitting.current = true
    setLoading(true)
    setError('')
    try {
      const { data } = await api.post('/auth/login', { username, password, client_id, otp })
      // El servidor manda ambas banderas juntas; se resuelven en orden sin
      // volver a llamar hasta tenerlas las dos.
      if (data.need_company) setStep('company')
      else if (data.need_otp) setStep('otp')
      else login(data)
    } catch (e) {
      setError(e.response?.data?.error || 'Usuario o contraseña incorrectos')
    } finally {
      setLoading(false)
      submitting.current = false
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    if (!username || !password) return setError('Completa todos los campos')
    doLogin()
  }

  // Con ticket viene del SSO; si no, del formulario de contraseña.
  const elegirEmpresa = (c) => {
    setEmpresa(c.id)
    setError('')
    if (ticket) canjear(ticket, c.id)
    else doLogin(c.id)
  }

  const volverACredenciales = () => {
    setStep('credentials'); setEmpresa(null); setTicket(null); setError('')
  }

  return (
    <div className="min-h-screen bg-navy-900 flex">
      {/* Panel izquierdo decorativo */}
      <div className="hidden lg:flex w-2/5 bg-gradient-to-br from-navy-800 to-navy-900 border-r border-white/10 flex-col items-center justify-center p-12 relative overflow-hidden">
        <div className="absolute -top-24 -left-24 w-80 h-80 rounded-full bg-primary/10"/>
        <div className="absolute -bottom-32 -right-16 w-96 h-96 rounded-full bg-primary/10"/>
        <div className="absolute top-1/2 -right-8 w-48 h-48 rounded-full bg-danger/10"/>

        <div className="relative z-10 flex flex-col items-center text-center">
          {/* Logo CafeteriaMS — centrado */}
          <img src="/logo-horizontal.png" alt="CafeteriaMS" className="w-52 mb-10 opacity-95"/>

          <div className="space-y-4 text-left">
            {[
              ['Control de acceso',      'Identifica empleados por número o huella digital'],
              ['Comandas en hospitales', 'Pedido de dietas por piso, listo para cocina'],
              ['Reportes en tiempo real','Descarga nómina y desglose en Excel'],
            ].map(([t, d]) => (
              <div key={t} className="flex items-start gap-3">
                <div className="w-5 h-5 rounded-full bg-primary/20 flex items-center justify-center mt-0.5 shrink-0">
                  <svg className="w-3 h-3 text-primary" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/>
                  </svg>
                </div>
                <div>
                  <div className="text-white text-sm font-medium">{t}</div>
                  <div className="text-white/35 text-xs mt-0.5">{d}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

      </div>

      {/* Panel derecho: formulario (fondo blanco) */}
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-white">
        {/* Logo CafeteriaMS horizontal — solo texto/logo, sin tarjeta (fondo blanco lo hace invisible) */}
        <img src="/login_right.png" alt="CafeteriaMS"
          className="w-72 mb-10 hidden lg:block"/>

        <div className="lg:hidden text-center mb-10">
          <img src="/login_right.png" alt="CafeteriaMS" className="w-48 mx-auto"/>
        </div>

        {step === 'credentials' && (
          <StepCredentials
            username={username} password={password}
            setUsername={setUsername} setPassword={setPassword}
            error={error} loading={loading} sso={sso}
            onSubmit={handleSubmit}
          />
        )}
        {step === 'company' && (
          <StepSelectCompany onSelect={elegirEmpresa} onBack={volverACredenciales} />
        )}
        {step === 'otp' && (
          <StepOtp error={error} loading={loading}
            onSubmit={(codigo) => doLogin(empresa, codigo)}
            onBack={volverACredenciales} />
        )}
      </div>
    </div>
  )
}
