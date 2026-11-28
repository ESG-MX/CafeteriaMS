import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider, useAuth, canSee, F } from './context/AuthContext'
import AppLayout, { NAV_GROUPS } from './layout/AppLayout'
import { landingFor } from './context/landing'

import Login         from './pages/Login'
import SinAcceso     from './pages/SinAcceso'
import Dashboard     from './pages/Dashboard'
import Clientes      from './pages/Clientes'
import Servicios     from './pages/Servicios'
import Dietas        from './pages/Dietas'
import Productos     from './pages/Productos'
import Menus         from './pages/Menus'
import Ventas        from './pages/Ventas'
import POS           from './pages/POS'
import Tickets       from './pages/Tickets'
import Corte         from './pages/Corte'
import Empleados     from './pages/Empleados'
import Scanner       from './pages/Scanner'
import Comandas      from './pages/Comandas'
import Censo         from './pages/Censo'
import Vales         from './pages/Vales'
import Cocina        from './pages/Cocina'
import Recepcion     from './pages/Recepcion'
import Extraordinarios from './pages/Extraordinarios'
import Historial     from './pages/Historial'
import HistorialComandas from './pages/HistorialComandas'
import Reportes      from './pages/Reportes'
import Consumo       from './pages/Consumo'
import Configuracion from './pages/Configuracion'
import Usuarios      from './pages/Usuarios'
import Bitacora      from './pages/Bitacora'

function AppRoutes() {
  const { session } = useAuth()

  if (!session) return <Login />

  const allItems = NAV_GROUPS.flatMap(g => g.items)

  // Pantalla de aterrizaje. La lógica vive en context/landing.js para poder
  // probarla: de ella depende que los kioscos apunten a la raíz del dominio.
  const first = landingFor(session, allItems)

  // Sesión válida pero sin NINGUNA pantalla visible (p. ej. rol `scanner` en
  // una unidad retail). Se atiende ANTES de montar las rutas: si no, `first`
  // caía a '/scanner', cuyo guard redirigía a '/scanner' otra vez — la
  // pantalla se quedaba en blanco, sin decir por qué.
  if (!first) return <AppLayout><SinAcceso /></AppLayout>

  // canSee() = permiso por rol + tipo de unidad (hospital → Comandas,
  // comedor → Scanner). Así no se llega a una pantalla que no aplica.
  const guard = (feature, element) =>
    canSee(session, feature) ? element : <Navigate to={first} replace />

  return (
    <AppLayout>
      <Routes>
        <Route path="/"          element={<Navigate to={first} replace />} />
        <Route path="/dashboard" element={guard(F.DASHBOARD, <Dashboard />)} />
        <Route path="/scanner"   element={guard(F.SCANNER,   <Scanner />)} />
        <Route path="/comandas"  element={guard(F.COMANDAS,  <Comandas />)} />
        <Route path="/censo"     element={guard(F.CENSO,     <Censo />)} />
        <Route path="/vales"     element={guard(F.VALES,     <Vales />)} />
        <Route path="/cocina"    element={guard(F.COCINA,    <Cocina />)} />
        <Route path="/recepcion" element={guard(F.RECEPCION, <Recepcion />)} />
        <Route path="/extraordinarios" element={guard(F.EXTRAORDINARIOS, <Extraordinarios />)} />
        <Route path="/clients"   element={guard(F.CLIENTES,  <Clientes />)} />
        <Route path="/services"  element={guard(F.SERVICIOS, <Servicios />)} />
        <Route path="/diets"     element={guard(F.DIETAS,    <Dietas />)} />
        <Route path="/pos"       element={guard(F.POS,       <POS />)} />
        <Route path="/products"  element={guard(F.PRODUCTOS, <Productos />)} />
        <Route path="/menus"     element={guard(F.MENUS,     <Menus />)} />
        <Route path="/ventas"    element={guard(F.VENTAS,    <Ventas />)} />
        <Route path="/tickets"   element={guard(F.TICKETS,   <Tickets />)} />
        <Route path="/corte"     element={guard(F.CORTE,     <Corte />)} />
        <Route path="/employees" element={guard(F.EMPLEADOS, <Empleados />)} />
        <Route path="/consumo"   element={guard(F.CONSUMO,   <Consumo />)} />
        <Route path="/purchases" element={guard(F.HISTORIAL, <Historial />)} />
        <Route path="/historial-comandas" element={guard(F.HISTORIAL_COMANDAS, <HistorialComandas />)} />
        <Route path="/reports"   element={guard(F.REPORTES,  <Reportes />)} />
        <Route path="/configuracion" element={guard(F.CONFIGURACION, <Configuracion />)} />
        {/* Ruta vieja: redirect por al menos un ciclo de deploy, para no dejar
            en 404 a quien la tenga guardada. Ver CLAUDE.md → Nomenclatura. */}
        <Route path="/metodos-cobro" element={<Navigate to="/configuracion" replace />} />
        <Route path="/users"     element={guard(F.USUARIOS,  <Usuarios />)} />
        <Route path="/bitacora"  element={guard(F.BITACORA,  <Bitacora />)} />
        <Route path="*"          element={<Navigate to={first} replace />} />
      </Routes>
    </AppLayout>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}
