import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import ErrorBoundary from './components/ErrorBoundary.jsx'
import { registrarSW } from './utils/actualizacion'

/* La app abre sin red: el worker sirve el bundle cacheado. Va ANTES del
   render y no se espera: si tarda o falla, la pantalla no se retrasa. */
registrarSW()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
