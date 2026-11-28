const jwt = require('jsonwebtoken');
const { esKiosco, esSoloLectura, tieneEmpresasAsignadas } = require('../lib/permissions');
const usersRepo = require('../repositories/users.repo');
const { diasSinEnlace } = require('../../shared/offline.json');

const SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  console.error('❌ FATAL: JWT_SECRET no está definido en las variables de entorno');
  process.exit(1);
}

/* ──────────────────────────────────────────────
   Middleware: valida el JWT en cada petición
   Coloca req.user = { id, username, role, client_id }
────────────────────────────────────────────── */
/* 🔒 Solo lectura (rol `super_consulta`). Vive AQUÍ, en el middleware que todas
   las rutas usan, y no como un guard por ruta: un guard por ruta se olvida en la
   siguiente ruta nueva y entonces el rol "de consulta" escribe. Lo único que se
   le permite fuera de GET es /api/auth/* (cerrar sesión, su contraseña, su
   segundo factor, cambiar de empresa): son de su propia cuenta, no de datos. */
const METODOS_LECTURA = new Set(['GET', 'HEAD', 'OPTIONS']);

/* 🔒 Un token de SESIÓN es el único que sirve aquí.
   El `state` del SSO ({nonce, uso:'sso'}) y el ticket ({uid, uso:'sso_ticket'}) se
   firman con la MISMA llave que las sesiones, y el primero se le entrega a
   cualquiera que abra /auth/sso/start. Sin amarrar el token a su propósito, ese
   `state` pasaba como sesión sin id, sin rol y sin empresa — y las rutas que acotan
   con `scopeClient(req) || req.body.client_id` caían en el client_id que mande quien
   llama. Se exige entonces: sin `uso` (los tokens de otro propósito lo llevan), con
   id numérico y con rol. El algoritmo también va fijo: no depende del default de la
   librería. */
const ALGORITMOS = ['HS256'];

function esTokenDeSesion(p) {
  return !!p && p.uso == null
    && Number.isInteger(p.id) && p.id > 0
    && typeof p.role === 'string' && p.role !== '';
}

function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer '))
    return res.status(401).json({ error: 'No autenticado — inicia sesión' });

  let user;
  try {
    user = jwt.verify(header.split(' ')[1], SECRET, { algorithms: ALGORITMOS });
  } catch {
    return res.status(401).json({ error: 'Sesión expirada — vuelve a iniciar sesión' });
  }
  if (!esTokenDeSesion(user))
    return res.status(401).json({ error: 'Sesión inválida — vuelve a iniciar sesión' });

  if (esSoloLectura(user.role) && !METODOS_LECTURA.has(req.method) && req.baseUrl !== '/api/auth')
    return res.status(403).json({
      error: 'Tu perfil es de solo consulta: no puede modificar información',
      solo_lectura: true,
    });

  req.user = user;

  /* 🔑 EMPRESA ELEGIDA POR UNA CUENTA DE EMPRESAS ASIGNADAS (super_consulta).
     Elige la empresa en la pantalla y la manda como `client_id` en el query. Se
     resuelve AQUÍ, una sola vez, y no en cada ruta: casi todas ya se acotan por
     `req.user.client_id`, así que con reemplazarlo por la elegida —solo para ESTA
     petición— quedan acotadas sin tocarlas (scopeClient, purchases.scopeOf,
     audit, comandas.report, employees…). Una ruta nueva hereda la regla sola.
     🚨 CIERRA POR DEFECTO: solo se acepta una empresa que esté en `user_clients`
     (y activa). Sin asignación, 403 — nunca se cae en "la del token", porque
     mostraría datos de una empresa con el nombre de otra. No se escribe el token:
     la empresa del token queda como la de arranque.
     ⚠️ Solo `client_id` se reemplaza. `client_name`, `client_type`,
     `manages_diets`, `uses_census` y `report_brand` siguen siendo los del token:
     el servidor no los lee (se comprobó) — los datos de cada unidad los lee de la
     base. No empezar a usarlos aquí sin resolverlos para la empresa elegida.
     Fuera de /api/auth, que es de su propia cuenta (ver el bloque de solo lectura). */
  const pedida = empresaPedida(req, user);
  if (pedida === null) return next();                       // el caso normal: síncrono
  if (pedida === false)
    return res.status(400).json({ error: 'Empresa inválida' });

  usersRepo.estaAsignada(user.id, pedida)
    .then((asignada) => {
      if (!asignada)
        return res.status(403).json({ error: 'Sin acceso a esta empresa' });
      req.user = { ...user, client_id: pedida };
      next();
    })
    .catch((e) => {
      console.error('[auth] no se pudo validar la empresa asignada:', e);
      res.status(500).json({ error: 'No se pudo validar la empresa' });
    });
}

/* ¿Esta petición pide una empresa distinta a la del token, siendo una cuenta de
   empresas asignadas? → su id (número) · `null` = no aplica · `false` = vino mal
   formada (se rechaza: ni se adivina ni se cae a la del token). */
function empresaPedida(req, user) {
  if (!tieneEmpresasAsignadas(user.role) || req.baseUrl === '/api/auth') return null;
  const crudo = req.query?.client_id;
  if (crudo === undefined || crudo === '') return null;
  if (typeof crudo !== 'string' || !/^[1-9]\d{0,9}$/.test(crudo)) return false;   // repetido (array), texto o negativo
  const id = Number(crudo);
  return id === Number(user.client_id) ? null : id;          // la misma del token: no hay nada que validar
}

/* ──────────────────────────────────────────────
   Middleware para /auth/renew ÚNICAMENTE.

   🔑 Un pase vencido sirve para PEDIR uno nuevo, no para cobrar. El middleware
   `auth` de arriba no cambia: ese token sigue siendo basura en /cobro/scan y
   en todo lo demás. Aquí solo se le deja llegar a la ventanilla, donde el
   servicio lo revalida contra la base (cuenta activa + token_version).

   Existe por las unidades sin señal: la terminal cobra todo el día con su
   copia local, y al volver el enlace su pase lleva horas vencido. Sin esto,
   el servidor cerraba la puerta JUSTO cuando había cobros que subir — y la
   cola se quedaba esperando a que alguien tecleara la contraseña, cosa que en
   plena hora de servicio nadie nota.

   ⚠️ Solo cuentas de KIOSCO. Una cuenta de persona (ADC, el operador) vuelve a
   entrar como siempre: ahí sí hay alguien enfrente que ve la pantalla.
   ⚠️ `ignoreExpiration` NO ignora la firma: un token inventado sigue muriendo.
────────────────────────────────────────────── */
const GRACIA_MS = diasSinEnlace * 86_400_000;

function authRenovacion(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer '))
    return res.status(401).json({ error: 'No autenticado — inicia sesión' });

  let payload;
  try {
    payload = jwt.verify(header.split(' ')[1], SECRET, { ignoreExpiration: true, algorithms: ALGORITMOS });
  } catch {
    return res.status(401).json({ error: 'Sesión expirada — vuelve a iniciar sesión' });
  }
  if (!esTokenDeSesion(payload))
    return res.status(401).json({ error: 'Sesión inválida — vuelve a iniciar sesión' });

  const vencidoHace = Date.now() - (payload.exp || 0) * 1000;
  if (vencidoHace > 0) {
    if (!esKiosco(payload.role) || vencidoHace > GRACIA_MS)
      return res.status(401).json({ error: 'Sesión expirada — vuelve a iniciar sesión' });
    // El servicio lo usa para exigir la revalidación contra la base
    req.renovacionVencida = Math.round(vencidoHace / 60000);   // minutos
  }

  req.user = payload;
  next();
}

/* ──────────────────────────────────────────────
   Middleware: solo super_admin puede acceder
────────────────────────────────────────────── */
function adminOnly(req, res, next) {
  if (req.user?.role !== 'super_admin')
    return res.status(403).json({ error: 'Acción restringida al operador' });
  next();
}

/* ──────────────────────────────────────────────
   Helper: devuelve el client_id a aplicar en queries
   - super_admin → usa el que mande en query/body (o null = sin filtro)
   - admin_empresa / scanner → forzado al del token (imposible ver otra empresa)
────────────────────────────────────────────── */
function scopeClient(req) {
  if (req.user.role === 'super_admin') {
    return req.query.client_id
      || req.body?.client_id
      || null;
  }
  return req.user.client_id;
}

/* 🔒 Para rutas que se acotan SOLO por la empresa y no tienen un guard de feature
   (hoy: menús). Un usuario que no es super_admin y no trae empresa no tiene a qué
   acotarse: se le niega, en vez de dejar que `scopeClient(req) || body.client_id`
   caiga en el client_id que él mande. */
function exigirEmpresa(req, res, next) {
  if (req.user?.role !== 'super_admin' && !req.user?.client_id)
    return res.status(403).json({ error: 'Tu sesión no está ligada a una empresa' });
  next();
}

module.exports = { auth, authRenovacion, adminOnly, scopeClient, exigirEmpresa, esTokenDeSesion, SECRET };
