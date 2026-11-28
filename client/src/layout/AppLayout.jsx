import { useState, useEffect, createContext, useContext, Fragment } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { aplicarSiHay } from '../utils/actualizacion'
import { useAuth } from '../context/AuthContext'
import { canSee, F } from '../context/AuthContext'
import { esKiosco, esNominal } from '../context/permissions'
import api from '../api'
import { logoDeCliente } from '../config/brands'
import ModalMfa from '../components/ModalMfa'
import AvisoActualizacion from '../components/AvisoActualizacion'
import AvisoServicio from '../components/AvisoServicio'
import useEmpresaElegida from '../hooks/useEmpresaElegida'
import {
  HomeIcon, ScanIcon, BuildingIcon, UtensilsIcon, DietIcon, UserIcon,
  ClipboardIcon, ChartIcon, SettingsIcon, LockIcon,
  LogoutIcon, MenuIcon, BoxIcon, TagIcon, CartIcon,
} from '../components/icons'
import useCerrarConEsc from '../hooks/useCerrarConEsc'

// ── Contexto del sidebar ──────────────────────────────────────────
const SidebarCtx = createContext({ open: true, toggle: () => {} })
export const useSidebar = () => useContext(SidebarCtx)

// ── Navegación ────────────────────────────────────────────────────
// ⚠️ `label` y `feature` van en español y coinciden con el archivo de la página;
// varias RUTAS siguen en inglés a propósito (ej. /purchases → "Historial"): los
// kioscos de Scanner/Cocina las tienen fijas. NO renombrar rutas sin leer la sección
// "⚠️ Nomenclatura" de CLAUDE.md.
// El `feature` sale del catálogo `F` (AuthContext) — no escribas el string a mano:
// un typo suelto no truena en build y la pantalla desaparece EN SILENCIO.
export const NAV_GROUPS = [
  {
    label: 'Operaciones',
    items: [
      { to: '/dashboard', label: 'Dashboard',         feature: F.DASHBOARD, icon: HomeIcon },
      { to: '/scanner',   label: 'Scanner',           feature: F.SCANNER,   icon: ScanIcon },
      { to: '/comandas',  label: 'Comandas',          feature: F.COMANDAS,  icon: ClipboardIcon },
      { to: '/censo',     label: 'Censo',             feature: F.CENSO,     icon: UserIcon },
      { to: '/vales',     label: 'Vales',             feature: F.VALES,     icon: ClipboardIcon },
      { to: '/cocina',    label: 'Cocina',            feature: F.COCINA,    icon: ScanIcon },
      { to: '/recepcion', label: 'Recepción',         feature: F.RECEPCION, icon: ClipboardIcon },
      { to: '/extraordinarios', label: 'Extraordinarios', feature: F.EXTRAORDINARIOS, icon: ClipboardIcon },
      { to: '/pos',       label: 'Punto de venta',    feature: F.POS,       icon: CartIcon },
    ],
  },
  {
    label: 'Administración',
    items: [
      { to: '/clients',   label: 'Clientes',          feature: F.CLIENTES,  icon: BuildingIcon },
      { to: '/services',  label: 'Servicios',         feature: F.SERVICIOS, icon: UtensilsIcon },
      { to: '/diets',     label: 'Dietas',            feature: F.DIETAS,    icon: DietIcon },
      { to: '/products',  label: 'Productos',         feature: F.PRODUCTOS, icon: BoxIcon },
      { to: '/employees', label: 'Empleados',         feature: F.EMPLEADOS, icon: UserIcon },
    ],
  },
  {
    label: 'Reportes',
    items: [
      { to: '/consumo',   label: 'Consumo',           feature: F.CONSUMO,   icon: ChartIcon },
      { to: '/purchases', label: 'Historial',         feature: F.HISTORIAL, icon: ClipboardIcon },
      { to: '/historial-comandas', label: 'Historial de Comandas', feature: F.HISTORIAL_COMANDAS, icon: ClipboardIcon },
      { to: '/reports',   label: 'Reportes',          feature: F.REPORTES,  icon: ChartIcon },
      { to: '/ventas',    label: 'Ventas',            feature: F.VENTAS,    icon: ChartIcon },
      { to: '/tickets',   label: 'Tickets',           feature: F.TICKETS,   icon: ClipboardIcon },
      { to: '/corte',     label: 'Corte de turno',    feature: F.CORTE,     icon: SettingsIcon },
    ],
  },
  {
    label: 'Sistema',
    items: [
      { to: '/configuracion', label: 'Configuración',   feature: F.CONFIGURACION, icon: SettingsIcon },
      { to: '/users',     label: 'Usuarios',          feature: F.USUARIOS,  icon: LockIcon },
      { to: '/bitacora',  label: 'Bitácora',          feature: F.BITACORA,  icon: ClipboardIcon },
    ],
  },
]

// ⚠️ Un rol que falte aquí sale con la etiqueta EN BLANCO (hay `|| {}` abajo,
// así que no truena). Al agregar un rol, agrégalo también aquí.
const ROLE_BADGE = {
  super_admin:   { label: 'Super Admin', cls: 'bg-primary/20 text-primary' },
  super_consulta: { label: 'Super Consulta', cls: 'bg-indigo-500/20 text-indigo-300' },
  admin_empresa: { label: 'Admin',       cls: 'bg-primary/20 text-primary' },
  scanner:       { label: 'Scanner',     cls: 'bg-green-500/20 text-green-400' },
  cocina:        { label: 'Cocina',      cls: 'bg-teal-500/20 text-teal-400' },
  comandas:      { label: 'Comandas',    cls: 'bg-amber-500/20 text-amber-400' },
  adc:           { label: 'ADC',         cls: 'bg-orange-500/20 text-orange-400' },
}

// ── Modal cambiar contraseña ──────────────────────────────────────
function ChangePasswordModal({ onClose }) {
  useCerrarConEsc(onClose)
  const { refreshSession } = useAuth()
  const [form, setForm]   = useState({ current: '', next: '', confirm: '' })
  const [error, setError] = useState('')
  const [ok, setOk]       = useState(false)
  const [saving, setSaving] = useState(false)
  const [show, setShow]   = useState(false)

  const submit = async () => {
    setError('')
    if (!form.current || !form.next || !form.confirm)
      return setError('Todos los campos son requeridos')
    if (form.next.length < 8)
      return setError('La nueva contraseña debe tener al menos 8 caracteres')
    if (form.next !== form.confirm)
      return setError('Las contraseñas nuevas no coinciden')
    setSaving(true)
    try {
      const { data } = await api.put('/auth/change-password', {
        current_password: form.current,
        new_password: form.next,
      })
      // Sin guardar el token nuevo, ESTA sesión también caería al renovar.
      if (data?.token) refreshSession({ token: data.token })
      setOk(true)
    } catch (e) {
      setError(e.response?.data?.error || 'Error al cambiar contraseña')
    } finally { setSaving(false) }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-lg font-bold text-gray-800">Cambiar contraseña</h2>
          <button onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-full text-gray-400 hover:bg-gray-100 transition-colors">
            ✕
          </button>
        </div>

        {ok ? (
          <div className="text-center py-4">
            <div className="text-4xl mb-3">✅</div>
            <p className="font-semibold text-gray-800">Contraseña actualizada</p>
            <p className="text-sm text-gray-500 mt-1">Usa la nueva contraseña en tu próximo inicio de sesión.</p>
            <button onClick={onClose}
              className="mt-5 w-full py-2 bg-primary text-white rounded-lg text-sm font-medium">
              Cerrar
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Contraseña actual</label>
              <input type={show ? 'text' : 'password'} autoComplete="new-password" value={form.current}
                onChange={e => setForm({ ...form, current: e.target.value })}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-primary transition"
                placeholder="Tu contraseña actual"/>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Nueva contraseña</label>
              <input type={show ? 'text' : 'password'} autoComplete="new-password" value={form.next}
                onChange={e => setForm({ ...form, next: e.target.value })}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-primary transition"
                placeholder="Mínimo 8 caracteres"/>
            </div>
            <div>
              <label className="text-xs font-medium text-gray-600 block mb-1">Confirmar nueva contraseña</label>
              <input type={show ? 'text' : 'password'} autoComplete="new-password" value={form.confirm}
                onChange={e => setForm({ ...form, confirm: e.target.value })}
                onKeyDown={e => e.key === 'Enter' && submit()}
                className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-primary transition"
                placeholder="Repite la nueva contraseña"/>
            </div>

            <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer select-none">
              <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} className="accent-primary"/>
              👁 Mostrar contraseñas
            </label>

            {error && (
              <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <button onClick={submit} disabled={saving}
              className="mt-1 w-full py-2.5 bg-primary hover:bg-primary-500 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-50">
              {saving ? 'Guardando...' : 'Actualizar contraseña'}
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── Tooltip de navegación (modo colapsado) ────────────────────────
function NavTooltip({ label, children }) {
  return (
    <div className="relative group/tip">
      {children}
      <div className="absolute left-full top-1/2 -translate-y-1/2 ml-3 px-2.5 py-1.5
        bg-navy-800 text-white text-xs font-medium rounded-lg whitespace-nowrap
        opacity-0 group-hover/tip:opacity-100 pointer-events-none transition-opacity z-50
        shadow-lg border border-white/10">
        {label}
        <div className="absolute right-full top-1/2 -translate-y-1/2 border-4 border-transparent border-r-navy-800"/>
      </div>
    </div>
  )
}

// ── Sidebar ───────────────────────────────────────────────────────
function Sidebar() {
  const { session, logout } = useAuth()
  const { open } = useContext(SidebarCtx)
  const badge    = ROLE_BADGE[session?.role] || {}
  const initials = (session?.username || session?.client_name || '?').slice(0, 2).toUpperCase()
  // La empresa con la que trabaja AHORA (una cuenta de empresas asignadas la elige en la pantalla)
  const empresa = useEmpresaElegida()
  const [changePwd, setChangePwd] = useState(false)
  const [mfa, setMfa] = useState(false)
  // Grupos del menú contraídos. Es comodidad por navegador: si el almacenamiento falla, arranca todo abierto.
  const [cerrados, setCerrados] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem('cms_nav_cerrados') || '[]')
      return Array.isArray(v) ? v : []
    } catch { return [] }
  })
  const alternar = (label) => setCerrados(prev => {
    const sig = prev.includes(label) ? prev.filter(l => l !== label) : [...prev, label]
    try { localStorage.setItem('cms_nav_cerrados', JSON.stringify(sig)) } catch { /* sin almacenamiento */ }
    return sig
  })
  // scanner y adc son cuentas operativas: no cambian su propia contraseña
  // Un kiosco (scanner, cocina) no cambia su contraseña: la gestiona el administrador.
  const canChangePwd = !esKiosco(session?.role) && session?.role !== 'adc'
  // Un kiosco es terminal compartida: el segundo factor no tendría dueño.
  const canMfa = esNominal(session?.role)

  return (
    <aside className={`
      bg-[#0F172A] text-white flex flex-col shrink-0 h-screen sticky top-0
      transition-all duration-300 ease-in-out overflow-hidden
      ${open ? 'w-60' : 'w-[68px]'}
    `}>
      {/* Logo */}
      <div className={`flex items-center justify-center border-b border-white/10 shrink-0
        ${open ? 'px-5 py-4' : 'px-0 py-4'}`}>
        {open ? (
          <img
            src="/logo-horizontal.png"
            alt="CafeteriaMS"
            className="h-10 w-auto object-contain"
          />
        ) : (
          <img
            src="/logo-icon.png"
            alt="CafeteriaMS"
            className="w-9 h-9 object-contain"
          />
        )}
      </div>

      {/* Navegación */}
      <nav className={`flex-1 overflow-y-auto overflow-x-hidden py-3 space-y-4 ${open ? 'px-3' : 'px-2'}`}>
        {NAV_GROUPS.map(group => {
          const visibleItems = group.items.filter(i => canSee(session, i.feature))
          if (!visibleItems.length) return null
          // Contraer un grupo solo aplica con el menú abierto: colapsado a íconos no hay títulos.
          const cerrado = open && cerrados.includes(group.label)
          return (
            <div key={group.label}>
              {open && (
                <button type="button" onClick={() => alternar(group.label)} aria-expanded={!cerrado}
                  className="w-full flex items-center justify-between text-white text-[15px] font-bold uppercase tracking-wide px-3 py-2 mb-0.5 rounded-lg whitespace-nowrap hover:bg-white/10 transition-all">
                  {group.label}
                  <svg width="12" height="12" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.6"
                    className={`transition-transform ${cerrado ? '-rotate-90' : ''}`}>
                    <path d="M2 3.5 5 6.5 8 3.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </button>
              )}
              {!open && <div className="h-px bg-white/10 mx-1 mb-1"/>}
              <div className={`space-y-0.5 ${cerrado ? 'hidden' : ''}`}>
                {visibleItems.map(item =>
                  open ? (
                    <NavLink key={item.to} to={item.to}
                      className={({ isActive }) => `
                        flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all
                        ${isActive
                          ? 'bg-primary text-white shadow-sm shadow-primary/30'
                          : 'text-white/60 hover:text-white hover:bg-white/10'}
                      `}>
                      <item.icon />
                      <span className="whitespace-nowrap">{item.label}</span>
                    </NavLink>
                  ) : (
                    <NavTooltip key={item.to} label={item.label}>
                      <NavLink to={item.to}
                        className={({ isActive }) => `
                          flex items-center justify-center w-10 h-10 mx-auto rounded-lg transition-all
                          ${isActive
                            ? 'bg-primary text-white shadow-sm shadow-primary/30'
                            : 'text-white/50 hover:text-white hover:bg-white/10'}
                        `}>
                        <item.icon />
                      </NavLink>
                    </NavTooltip>
                  )
                )}
              </div>
            </div>
          )
        })}
      </nav>

      {/* Usuario */}
      <div className={`border-t border-white/10 shrink-0 ${open ? 'px-3 py-3' : 'px-2 py-3'}`}>
        {open ? (
          <>
            <div className="flex items-center gap-2.5 px-2 mb-2">
              <div className="w-8 h-8 rounded-full bg-primary flex items-center justify-center text-white text-xs font-bold shrink-0">
                {initials}
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-white text-xs font-semibold truncate">
                  {session?.username || session?.client_name}
                </div>
                {empresa.nombre && !esKiosco(session?.role) && (
                  <div className="text-white/40 text-[11px] truncate">{empresa.nombre}</div>
                )}
                <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${badge.cls}`}>
                  {badge.label}
                </span>
              </div>
            </div>
            {canChangePwd && (
              <button onClick={() => setChangePwd(true)}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-white/40 hover:text-white/70 hover:bg-white/10 transition-colors text-xs font-medium">
                🔑 Cambiar contraseña
              </button>
            )}
            {canMfa && (
              <button onClick={() => setMfa(true)}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-white/40 hover:text-white/70 hover:bg-white/10 transition-colors text-xs font-medium">
                🔐 Verificación en dos pasos
              </button>
            )}
            <button onClick={logout}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors text-xs font-medium">
              <LogoutIcon />
              Cerrar sesión
            </button>
          </>
        ) : (
          <>
            {canChangePwd && (
              <NavTooltip label="Cambiar contraseña">
                <button onClick={() => setChangePwd(true)}
                  className="flex items-center justify-center w-10 h-10 mx-auto rounded-lg text-white/40 hover:text-white/70 hover:bg-white/10 transition-colors text-base">
                  🔑
                </button>
              </NavTooltip>
            )}
            {canMfa && (
              <NavTooltip label="Verificación en dos pasos">
                <button onClick={() => setMfa(true)}
                  className="flex items-center justify-center w-10 h-10 mx-auto rounded-lg text-white/40 hover:text-white/70 hover:bg-white/10 transition-colors text-base">
                  🔐
                </button>
              </NavTooltip>
            )}
            <NavTooltip label="Cerrar sesión">
              <button onClick={logout}
                className="flex items-center justify-center w-10 h-10 mx-auto rounded-lg text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                <LogoutIcon />
              </button>
            </NavTooltip>
          </>
        )}
      </div>

      {changePwd && <ChangePasswordModal onClose={() => setChangePwd(false)} />}
      {mfa && <ModalMfa onClose={() => setMfa(false)} />}
    </aside>
  )
}

// ── Topbar ────────────────────────────────────────────────────────
function Topbar() {
  const location = useLocation()

  /* Cambiar de pantalla es, por definición, un momento tranquilo: no hay nada
     a medio capturar. Es donde se aplica la versión nueva fuera del Scanner,
     que tiene su propia noción de reposo (ahí sí puede haber un cobro en
     vuelo). Si no hay nada esperando, no hace nada. */
  useEffect(() => { aplicarSiHay() }, [location.pathname])

  const { session } = useAuth()
  const { open, toggle } = useContext(SidebarCtx)
  const allItems  = NAV_GROUPS.flatMap(g => g.items)
  const current   = allItems.find(i => location.pathname.startsWith(i.to))
  const empresa = useEmpresaElegida()
  /* 🚨 El logo sale de `report_brand`, que viaja en el token: es el de la empresa del TOKEN.
     Si una cuenta de empresas asignadas eligió otra, ese logo sería de una empresa distinta
     a la que dice el nombre — mejor sin logo que con el equivocado. */
  const logoCliente = empresa.elegida ? null : logoDeCliente(session?.report_brand)

  return (
    <header className="h-14 bg-white border-b border-gray-100 flex items-center px-4 gap-3 shrink-0">
      <button onClick={toggle}
        className="w-9 h-9 flex items-center justify-center rounded-lg text-gray-400 hover:text-navy-900 hover:bg-gray-100 transition-colors shrink-0">
        <MenuIcon />
      </button>
      <div className="flex items-center gap-1.5 text-sm">
        <img src="/logo-icon.png" alt="CafeteriaMS" className="w-5 h-5 object-contain opacity-60" />
        <span className="text-gray-300">/</span>
        <span className="text-gray-700 font-semibold">{current?.label || ''}</span>
      </div>

      <div className="ml-auto flex items-center gap-4 shrink-0">
        {/* Logo del cliente — mismo registro que los Excel (clients.report_brand) */}
        {logoCliente && (
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:block text-xs text-gray-400">{session?.client_name}</span>
            <img src={logoCliente} alt={session?.client_name || 'Cliente'}
              // Si falta el archivo se esconde, en vez de dejar la imagen rota.
              onError={e => { e.currentTarget.style.display = 'none' }}
              className="h-8 w-auto max-w-[120px] object-contain"/>
          </div>
        )}
      </div>
    </header>
  )
}

// ── Layout principal ──────────────────────────────────────────────
export default function AppLayout({ children }) {
  const [open, setOpen] = useState(true)
  const empresa = useEmpresaElegida()

  return (
    <SidebarCtx.Provider value={{ open, toggle: () => setOpen(o => !o) }}>
      <div className="h-screen overflow-hidden bg-gray-50 flex">
        <Sidebar />
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <Topbar />
          {/* Avisos de actualización: banners, no modales (no tapan lo que se captura) */}
          <AvisoActualizacion />
          <AvisoServicio />
          {/* El scroll vive aquí, no en la ventana: la barra superior y los avisos quedan fijos, y una
              pantalla puede dejar fijo lo suyo con `sticky` (ver Consumo). */}
          <main className="flex-1 min-h-0 p-6 overflow-auto">
            {/* 🔑 Al cambiar de empresa (cuenta de empresas asignadas) la pantalla se REMONTA: se
                reinicia su estado y vuelve a pedir todo con la nueva. Es lo que el cambiador de la
                barra lograba recargando la app —sin recargarla—: mezclar el estado de la empresa
                anterior con la nueva es justo el error que se quiere evitar. Para los demás roles
                la llave es fija y no pasa nada. */}
            <Fragment key={empresa.activo ? empresa.id : 'fija'}>
              {children}
            </Fragment>
          </main>
        </div>
      </div>
    </SidebarCtx.Provider>
  )
}
