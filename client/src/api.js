import axios from 'axios';
import { TIMEOUT_GENERAL } from './utils/conexion';
import { tieneEmpresasAsignadas } from './context/permissions';
import { LLAVE_EMPRESA_ELEGIDA, leerElegida, conEmpresaElegida } from './utils/empresaElegida';
import { registrarFallo, registrarExito } from './utils/estadoServicio';
import { cuentaComoProceso, iniciarProceso, terminarProceso } from './utils/procesosEnCurso';

// En desarrollo usa VITE_API_URL (.env.development)
// En producción usa /api (mismo servidor Express)
/* 🚨 axios NO trae timeout por default (0 = esperar indefinidamente). El
   27-ago-2026 Demo Company A operó con red degradada y cada cobro dejaba la pantalla
   colgada sin que nada la liberara.
   Este es la RED DE SEGURIDAD, generosa a propósito: aquí caen operaciones
   legítimamente lentas (Excel de facturación del mes, plantilla de 200
   empleados). El camino del cobro pasa su propio timeout, mucho más corto. */
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  timeout: TIMEOUT_GENERAL,
});

// Adjunta el JWT en cada petición automáticamente
api.interceptors.request.use(config => {
  try {
    const session = JSON.parse(localStorage.getItem('cms_session') || '{}');
    if (session.token) {
      config.headers.Authorization = `Bearer ${session.token}`;
      /* 🔑 Una cuenta de empresas asignadas (super_consulta) trabaja con la empresa que ELIGIÓ
         en una pantalla, no con la del token. Aquí se lleva a TODO `GET`: si una pantalla
         —o una nueva— olvida mandarla, el servidor la acotaría a la del token y se vería la
         empresa A con el nombre de la B. El servidor sigue siendo quien valida (user_clients).
         Lo que la pantalla manda por su cuenta gana. Ver utils/empresaElegida.js. */
      if (tieneEmpresasAsignadas(session.role)) {
        const elegida = leerElegida(sessionStorage.getItem(LLAVE_EMPRESA_ELEGIDA), session.id ?? session.username);
        if (elegida) return conEmpresaElegida(config, elegida.id);
      }
    }
  } catch {}
  return config;
});

/* Anota CUÁNDO salió cada petición. Es lo que permite distinguir, al contestar,
   una respuesta rezagada de justo antes de un reinicio de una que prueba que el
   sistema ya volvió (ver `registrarExito` en utils/estadoServicio.js).
   Se registra DESPUÉS del interceptor de arriba, así que axios lo corre ANTES
   (los de petición se ejecutan en orden inverso): la marca viaja en `config`. */
api.interceptors.request.use(config => {
  config.__t0 = Date.now();
  /* También anota si es de las peticiones que NO conviene interrumpir con una
     recarga (las que modifican datos y las descargas): una actualización de la app
     espera a que terminen. Ver utils/procesosEnCurso.js. */
  if (cuentaComoProceso(config)) config.__proc = iniciarProceso();
  return config;
});

// Si el token expira, cierra sesión automáticamente
api.interceptors.response.use(
  res => {
    terminarProceso(res.config?.__proc);
    /* El sistema contestó: si había un aviso de "actualizando", se quita. */
    registrarExito(res.config?.__t0);
    return res;
  },
  err => {
    // Terminó, aunque haya sido mal (error, timeout o cancelación): ya no hay nada en vuelo.
    terminarProceso(err.config?.__proc);
    /* Avisa de un 502/503/504 o de una caída de red (el sistema se está
       desplegando). Solo ANOTA: el error sigue su camino y cada pantalla lo
       maneja como siempre. Un timeout o una cancelación no cuentan. */
    registrarFallo(err);
    /* ⚠️ Solo un 401 REAL cierra la sesión. Un fallo de red deja `response` en
       undefined y no debe desloguear: durante un corte, botar al cajero al
       Login es dejarlo fuera —el Login necesita servidor para completarse. */
    if (err.response?.status === 401) {
      localStorage.removeItem('cms_session');
      window.location.href = '/';
    }
    /* Una empresa elegida que ya no es suya (asignación retirada) haría que CADA petición diera
       403. Se descarta la elección y se recarga: vuelve a la empresa del token. Sin esto la
       pantalla quedaría muerta hasta cerrar la pestaña. Solo con una elección guardada, para no
       entrar en bucle. */
    if (err.response?.status === 403 && err.response?.data?.error === 'Sin acceso a esta empresa') {
      try {
        if (sessionStorage.getItem(LLAVE_EMPRESA_ELEGIDA)) {
          sessionStorage.removeItem(LLAVE_EMPRESA_ELEGIDA);
          window.location.reload();
        }
      } catch {}
    }
    return Promise.reject(err);
  }
);

export default api;
