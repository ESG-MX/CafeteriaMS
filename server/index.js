require('dotenv').config();

const express   = require('express');
const cors      = require('cors');
const helmet    = require('helmet');
const { crearLoginLimiter, crearLimitador } = require('./lib/limitadorLogin');
const { manejadorErrores } = require('./lib/errorSeguro');

// Express 4 no atrapa el rechazo de un handler async: sin esto, un fallo sin try/catch
// TERMINA el proceso (Node >= 15) y tira el servicio a todas las empresas. Va ANTES de
// montar las rutas. Ver lib/asyncErrores.js.
require('./lib/asyncErrores').instalar();
process.on('unhandledRejection', (motivo) => console.error('[unhandledRejection]', motivo));
const path      = require('path');
const fs        = require('fs');
const http      = require('http');
const wsModule  = require('./ws');
const { init: initDB } = require('./db');

const app      = express();
const server   = http.createServer(app);
const distPath = path.join(__dirname, '../client/dist');

// ── Trust proxy (Azure App Service / load balancer) ───────────────
app.set('trust proxy', 1);

// ── Seguridad: headers HTTP ────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // React maneja su propio CSP
  crossOriginEmbedderPolicy: false,
}));

// ── CORS ───────────────────────────────────────────────────────────

const ALLOWED_ORIGINS = [
  'https://cafeteria-demo.azurewebsites.net',
  'https://cafeteria.example.com',   // dominio personalizado de producción
  'http://localhost:5173',
  'http://localhost:5174',
  ...(process.env.ALLOWED_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean),
];
// CORS SOLO en /api. Los estáticos (bundle con crossorigin) NO pasan por aquí:
// así un dominio no listado nunca vuelve a devolver 500 en el JS → nada de
// pantalla en blanco. La API sí valida el origen.
app.use('/api', cors((req, cb) => {
  const origin = req.header('Origin');
  const allow  = { origin: true, credentials: true };
  if (!origin || ALLOWED_ORIGINS.includes(origin)) return cb(null, allow);
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  if (host && origin === `https://${host}`) return cb(null, allow);
  console.warn(`CORS bloqueado: ${origin}`);
  cb(Object.assign(new Error('Origen no permitido'), { status: 403 }));
}));

// 10 intentos fallidos / 15 min por IP. Ver lib/limitadorLogin.js (la llave y su prueba).
const loginLimiter = crearLoginLimiter();
/* ── Sonda de salud ────────────────────────────────────────────────────────
   La usa el kiosco para saber si ALCANZA la central, no si tiene wifi:
   `navigator.onLine` reporta el enlace de LAN y miente — una unidad con el CPE
   levantado y sin ruta a Azure aparecería "en línea" y estaría muerta.

   🚨 SIN `auth` a propósito. Con sesión, durante un corte largo el token caduca
   y el sondeo empezaría a devolver 401, que dispara el cierre de sesión: la
   sonda que existe para detectar el problema lo estaría causando.
   No expone nada: responde una marca de tiempo y ya.

   ⚠️ Tampoco toca la BASE. Mide el camino navegador→servidor, que es el enlace
   que se cae. Si además consultara SQL, una base lenta se leería como "red
   caída" y mandaría a revisar la antena. */
app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

app.use('/api/auth/login', loginLimiter);

/* Las demás rutas de /api/auth, por IP y contando TODAS las peticiones. Los topes son
   holgados a propósito: muchas terminales comparten la IP de una unidad.
   · renew: cada sesión renueva cada 5 min; 300 / 15 min cubren ~100 sesiones por IP.
   · mfa (alta, confirmación, baja, códigos de respaldo): operaciones de una persona.
   · sso/exchange: el ticket dura 60 s y se canjea una vez por inicio de sesión. */
app.use('/api/auth/renew',        crearLimitador({ max: 300 }));
app.use('/api/auth/mfa',          crearLimitador({ max: 30 }));
app.use('/api/auth/sso/exchange', crearLimitador({ max: 30 }));

app.use(express.json({ limit: '1mb' })); // límite en body JSON

app.use('/api/auth',       require('./routes/auth'));
app.use('/api/dashboard',  require('./routes/dashboard'));
app.use('/api/users',      require('./routes/users'));
app.use('/api/audit',      require('./routes/audit'));   // bitácora / auditoría
app.use('/api/clients',    require('./routes/clients'));
app.use('/api/services',   require('./routes/services'));
app.use('/api/employees',  require('./routes/employees'));
app.use('/api/cobro',      require('./routes/cobro'));  // cobro de comedor (núm. empleado + biométrico). Antes /api/rfid
app.use('/api/purchases',  require('./routes/purchases'));
app.use('/api/schedules',  require('./routes/schedules'));
app.use('/api/diets',      require('./routes/diets'));
app.use('/api/comandas',   require('./routes/comandas'));
app.use('/api/placa',      require('./routes/placa'));
app.use('/api/vales',      require('./routes/vales'));   // vales con folio y firma (hospitales de formato simple)
app.use('/api/patients',   require('./routes/patients'));  // censo de pacientes (hospital con uses_census)
app.use('/api/entregas',   require('./routes/entregas'));  // recepción de charolas con firma (Frente 3)
app.use('/api/products',   require('./routes/products'));
app.use('/api/menus',      require('./routes/menus'));
app.use('/api/orders',     require('./routes/orders'));
// /api/sign-print se retiró (ago-2026): QZ Tray se firma en el navegador.
// Ver CLAUDE.md → Impresión de tickets.

if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get('*', (req, res) => {
    /* 🚨 Una ruta /api que NO existe no debe contestar con la página de la app: respondía 200 con
       index.html, y una descarga (reporte, Excel) guardaba ese HTML con extensión .xlsx — Excel decía
       «formato o extensión no válidos» y nadie sabía por qué. Pasó con un servidor que arrancó antes
       de que existiera la ruta. */
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Ruta no encontrada' });
    res.sendFile(path.join(distPath, 'index.html'));
  });
  console.log('✅ Sirviendo frontend desde client/dist');
} else {
  console.log('⚠️  client/dist no encontrado — ejecuta: npm run build');
}

/* 🔒 Manejador GLOBAL de errores: va DESPUÉS de todas las rutas. Lo que ninguna ruta atrapó
   (JSON mal formado, cuerpo demasiado grande, archivo rechazado, origen bloqueado,
   cualquier excepción) responde un mensaje genérico y deja el detalle en el registro del
   servidor, en vez de la página de error de Express con la pila. Ver lib/errorSeguro.js. */
app.use(manejadorErrores);

const PORT = process.env.PORT || 3001;

async function start() {
  try {
    await initDB();
    server.listen(PORT, () => {
      wsModule.init(server);
      console.log(`✅ Servidor CafeteriaMS corriendo en puerto ${PORT}`);
    });
  } catch (err) {
    console.error('❌ Error al iniciar el servidor:', err.message);
    process.exit(1);
  }
}

start();
