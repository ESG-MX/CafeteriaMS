const sql    = require('mssql');
const bcrypt = require('bcrypt');
const parseConnectionString = require('./lib/parseConnectionString');

let pool = null;

/* Pruebas usa una BASE copiada, no una tabla aparte, así que siempre es
   'clients'. El override se conserva por si se necesita. */
const CLIENTS_TABLE = process.env.CLIENTS_TABLE || 'clients';

/* Convierte ? → @p0, @p1… (SQLite usa ? ; mssql usa parámetros nombrados) */
function convertParams(query) {
  let i = 0;
  return query.replace(/\?/g, () => `@p${i++}`);
}

/* INSERT/UPDATE/DELETE → { lastID } */
async function runAsync(query, params = []) {
  const q        = convertParams(query);
  const isInsert = /^\s*INSERT\s+INTO\s/i.test(q);
  const finalQ   = isInsert ? `${q};\nSELECT SCOPE_IDENTITY() AS lastID` : q;
  const req = pool.request();
  params.forEach((v, i) => req.input(`p${i}`, v ?? null));
  const result = await req.query(finalQ);
  return { lastID: result.recordset?.[0]?.lastID ?? null };
}

/* SELECT → primera fila o null */
async function getAsync(query, params = []) {
  const req = pool.request();
  params.forEach((v, i) => req.input(`p${i}`, v ?? null));
  const result = await req.query(convertParams(query));
  return result.recordset[0] ?? null;
}

/* SELECT → array de filas */
async function allAsync(query, params = []) {
  const req = pool.request();
  params.forEach((v, i) => req.input(`p${i}`, v ?? null));
  const result = await req.query(convertParams(query));
  return result.recordset;
}

/* Agrega una columna solo si no existe — idempotente */
async function addColIfMissing(table, col, def) {
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME='${table}' AND COLUMN_NAME='${col}'
    )
    ALTER TABLE ${table} ADD ${col} ${def}
  `);
}

/* FLOAT → DECIMAL(10,2). Idempotente y conserva la nulabilidad. Falla SUAVE:
   quedarse en FLOAT es el estado de hoy, tumbar el arranque sería peor.

   🚨 Las columnas de dinero se declaran `NOT NULL DEFAULT 0`, y ese DEFAULT es un
   constraint que hay que SOLTAR antes de convertir y volver a poner después. Las
   tres operaciones van en UNA transacción a propósito: sueltas, una interrupción
   entre la primera y la tercera —se cae la conexión, el App Service se reinicia a
   medio arranque— dejaba la columna convertida y SIN su default, y el arranque
   siguiente ya no lo repone porque sale temprano al ver que no es `float`. Sin
   default, cualquier INSERT que omita la columna falla por NOT NULL, y cinco de
   estas columnas las escribe Pick & Go: se rompe la otra app y aquí no falla
   ninguna prueba. Ver docs/ESQUEMA.sql. */
async function moneyCol(table, col) {
  try {
    const r = await pool.request().query(`
      SELECT DATA_TYPE AS t, IS_NULLABLE AS n FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME='${table}' AND COLUMN_NAME='${col}'`);
    const row = r.recordset[0];
    if (!row || row.t !== 'float') return;

    const d = await pool.request().query(`
      SELECT dc.name, dc.definition
      FROM sys.default_constraints dc
      JOIN sys.columns sc ON sc.default_object_id = dc.object_id
      JOIN sys.tables   st ON st.object_id = sc.object_id
      WHERE st.name='${table}' AND sc.name='${col}'`);
    const def = d.recordset[0] || null;

    /* Un solo lote transaccional: o quedan las tres o no queda ninguna. El
       rollback devuelve la columna a FLOAT con su default — el estado de hoy,
       que es un estado seguro.
       🚨 El TRY/CATCH de T-SQL no es adorno: sin él, un ALTER que falla aborta
       el lote y deja la TRANSACCIÓN ABIERTA en una conexión del pool, reteniendo
       bloqueos sobre la tabla hasta que esa conexión se recicle. `THROW` la
       vuelve a lanzar para que el catch de JS la registre. */
    const nulabilidad = row.n === 'NO' ? 'NOT NULL' : 'NULL';
    await pool.request().query(`
      BEGIN TRY
        BEGIN TRANSACTION;
        ${def ? `ALTER TABLE [${table}] DROP CONSTRAINT [${def.name}];` : ''}
        ALTER TABLE [${table}] ALTER COLUMN [${col}] DECIMAL(10,2) ${nulabilidad};
        ${def ? `ALTER TABLE [${table}] ADD CONSTRAINT [${def.name}] DEFAULT ${def.definition} FOR [${col}];` : ''}
        COMMIT;
      END TRY
      BEGIN CATCH
        IF XACT_STATE() <> 0 ROLLBACK;
        THROW;
      END CATCH`);
    console.log(`💲 ${table}.${col}: FLOAT → DECIMAL(10,2)`);
  } catch (e) {
    console.error(`⚠️ No se pudo convertir ${table}.${col} a DECIMAL:`, e.message);
  }
}

async function colExists(table, col) {
  const r = await pool.request().query(`
    SELECT 1 AS x FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_NAME='${table}' AND COLUMN_NAME='${col}'`);
  return r.recordset.length > 0;
}

/* ──────────────────────────────────────────────
   Creación de tablas en T-SQL (SQL Server / Azure SQL)
────────────────────────────────────────────── */
async function createTables() {
  const tables = [
    `IF OBJECT_ID('clients','U') IS NULL
     CREATE TABLE clients (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       name       NVARCHAR(255) NOT NULL,
       rfc        NVARCHAR(100),
       contact    NVARCHAR(255),
       phone      NVARCHAR(50),
       email      NVARCHAR(255),
       active     INT DEFAULT 1,
       created_at DATETIME DEFAULT GETDATE()
     )`,
    `IF OBJECT_ID('service_types','U') IS NULL
     CREATE TABLE service_types (
       id          INT IDENTITY(1,1) PRIMARY KEY,
       name        NVARCHAR(255) NOT NULL,
       description NVARCHAR(MAX),
       price       DECIMAL(10,2) NOT NULL DEFAULT 0,
       active      INT DEFAULT 1,
       created_at  DATETIME DEFAULT GETDATE()
     )`,
    `IF OBJECT_ID('client_services','U') IS NULL
     CREATE TABLE client_services (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       client_id       INT NOT NULL REFERENCES clients(id),
       service_type_id INT NOT NULL REFERENCES service_types(id),
       daily_limit     INT DEFAULT 0,
       weekly_limit    INT DEFAULT 0,
       active          INT DEFAULT 1,
       CONSTRAINT UQ_client_services UNIQUE (client_id, service_type_id)
     )`,
    `IF OBJECT_ID('employees','U') IS NULL
     CREATE TABLE employees (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       employee_number NVARCHAR(100) NOT NULL,
       name            NVARCHAR(255),
       email           NVARCHAR(255),
       department      NVARCHAR(255),
       position        NVARCHAR(255),
       client_id       INT REFERENCES clients(id),
       active          INT DEFAULT 1,
       created_at      DATETIME DEFAULT GETDATE(),
       CONSTRAINT UQ_employees UNIQUE (employee_number, client_id)
     )`,
    `IF OBJECT_ID('purchases','U') IS NULL
     CREATE TABLE purchases (
       id               INT IDENTITY(1,1) PRIMARY KEY,
       /* Nombre legacy: el RFID físico se retiró. Guarda el IDENTIFICADOR con el
          que entró el cobro — el número tecleado, bio:<id>, face:<id>.
          🚨 OJO CON EL TIEMPO VERBAL: en la rama pruebas el servicio ya la manda
          en NULL (sep-2026, decisión del negocio), pero PRODUCCIÓN LA SIGUE
          ESCRIBIENDO hasta que ese cambio llegue a master. O sea que hoy la
          columna tiene datos y los seguirá teniendo. Cuando el merge ocurra, el
          corte queda en esa fecha: un conteo por método responde hasta ahí y no
          más.
          ⚠️ Se volvió nullable para poder dejar de escribirla: nació NOT NULL y
          sin default, así que omitirla habría hecho fallar TODO INSERT de cobro.
          La columna NO se borra — las filas históricas son la única evidencia de
          por qué método entró cada cobro, y volver a llenarla es una línea en el
          servicio. Ver CLAUDE.md → Lógica central de cobro. */
       rfid_code        NVARCHAR(100) NULL,

       employee_id      INT,
       employee_name    NVARCHAR(255),
       employee_number  NVARCHAR(100),
       client_id        INT,
       service_type_id  INT REFERENCES service_types(id),
       service_name     NVARCHAR(255),
       price            DECIMAL(10,2) NOT NULL DEFAULT 0,
       status           NVARCHAR(50) DEFAULT 'approved',
       rejection_reason NVARCHAR(MAX),
       created_at       DATETIME DEFAULT GETDATE()
     )`,
    `IF OBJECT_ID('schedules','U') IS NULL
     CREATE TABLE schedules (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       service_type_id INT NOT NULL REFERENCES service_types(id),
       day_of_week     INT NOT NULL,
       start_time      NVARCHAR(5) NOT NULL,
       end_time        NVARCHAR(5) NOT NULL,
       active          INT DEFAULT 1
     )`,
    `IF OBJECT_ID('employee_limits','U') IS NULL
     CREATE TABLE employee_limits (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       employee_id     INT NOT NULL REFERENCES employees(id),
       service_type_id INT REFERENCES service_types(id),
       daily_limit     INT DEFAULT 0,
       weekly_limit    INT DEFAULT 0,
       CONSTRAINT UQ_employee_limits UNIQUE (employee_id, service_type_id)
     )`,
    `IF OBJECT_ID('client_scan_methods','U') IS NULL
     CREATE TABLE client_scan_methods (
       id        INT IDENTITY(1,1) PRIMARY KEY,
       client_id INT NOT NULL REFERENCES clients(id),
       method    NVARCHAR(50) NOT NULL
                 /* 🔑 Lo que distingue a los métodos NO es la parte del cuerpo:
                    es QUIÉN hace el cotejo. 'biometric' = la huella que compara
                    el NAVEGADOR (NBIS, plantilla guardada aquí);
                    'external_device' = un aparato de red que compara SOLO y nos
                    entrega una identidad ya resuelta — hoy el Hikvision por
                    rostro, mañana el mismo por huella o un Suprema.
                    ⚠️ Se llamó 'facial' hasta sep-2026 y se renombró antes de
                    que ninguna unidad lo usara: nombrar la modalidad es como
                    nació rfid_code, una columna que se llama como una
                    tecnología retirada. La etiqueta que ve el cajero sí dice
                    "Facial" — eso describe lo que la persona hace enfrente.
                    ⛔ Sin acentos graves en este comentario: va DENTRO de un
                    template literal y cerraría la cadena.
                    Ver COBRO-FACIAL.md → Y por eso el método se renombró a. */
                 CHECK(method IN ('employee_number','biometric','external_device')),
       enabled   INT DEFAULT 0,
       CONSTRAINT UQ_scan_methods UNIQUE (client_id, method)
     )`,
    `IF OBJECT_ID('users','U') IS NULL
     CREATE TABLE users (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       username   NVARCHAR(100) UNIQUE NOT NULL,
       password   NVARCHAR(255) NOT NULL,
       role       NVARCHAR(50) NOT NULL
                  CHECK(role IN ('super_admin','super_consulta','admin_empresa','scanner','cocina','adc','comandas')),
       client_id  INT REFERENCES clients(id),
       active     INT DEFAULT 1,
       created_at DATETIME DEFAULT GETDATE()
     )`,
    /* Empresas asignadas a una cuenta que opera VARIAS (rol super_consulta). Una
       fila por pareja. La cuenta trabaja con UNA a la vez (la del token) y esta
       tabla es lo único que valida a cuál puede cambiarse. Solo de CafeteriaMS. */
    `IF OBJECT_ID('user_clients','U') IS NULL
     CREATE TABLE user_clients (
       user_id    INT NOT NULL REFERENCES users(id)   ON DELETE CASCADE,
       client_id  INT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
       created_at DATETIME DEFAULT GETDATE(),
       CONSTRAINT PK_user_clients PRIMARY KEY (user_id, client_id)
     )`,
    // Acceso individual por empleado por servicio (reemplaza employee_limits)
    `IF OBJECT_ID('employee_service_access','U') IS NULL
     CREATE TABLE employee_service_access (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       employee_id     INT NOT NULL REFERENCES employees(id),
       service_type_id INT NOT NULL REFERENCES service_types(id),
       enabled         INT NOT NULL DEFAULT 1,
       daily_limit     INT NOT NULL DEFAULT 0,
       weekly_limit    INT NOT NULL DEFAULT 0,
       CONSTRAINT UQ_employee_service_access UNIQUE (employee_id, service_type_id)
     )`,
    // ── Hospitales: catálogo de dietas (global, gestionado por super_admin) ──
    `IF OBJECT_ID('diets','U') IS NULL
     CREATE TABLE diets (
       id          INT IDENTITY(1,1) PRIMARY KEY,
       name        NVARCHAR(255) NOT NULL,
       description NVARCHAR(MAX),
       active      INT DEFAULT 1,
       created_at  DATETIME DEFAULT GETDATE()
     )`,
    // ── Hospitales: camas por unidad ─────────────────────────────────
    `IF OBJECT_ID('beds','U') IS NULL
     CREATE TABLE beds (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       client_id  INT NOT NULL REFERENCES clients(id),
       number     NVARCHAR(50) NOT NULL,
       active     INT DEFAULT 1,
       created_at DATETIME DEFAULT GETDATE(),
       CONSTRAINT UQ_beds UNIQUE (client_id, number)
     )`,
    // ── Hospitales: comandas (pedido de dieta por cama) ──────────────
    // Datos denormalizados (bed_number, diet_name, etc.) para proteger el
    // historial aunque luego se renombre/borre una cama o dieta.
    `IF OBJECT_ID('comandas','U') IS NULL
     CREATE TABLE comandas (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       client_id       INT NOT NULL,
       client_name     NVARCHAR(255),
       bed_id          INT,
       bed_number      NVARCHAR(50),
       diet_id         INT,
       diet_name       NVARCHAR(255),
       meal            NVARCHAR(20) NOT NULL,
       comments        NVARCHAR(MAX),
       status          NVARCHAR(20) DEFAULT 'pendiente',
       service_date    DATE,
       created_by      INT,
       created_by_name NVARCHAR(100),
       created_at      DATETIME DEFAULT GETDATE()
     )`,
    /* Censo de pacientes (clients.uses_census). Ver CLAUDE.md → Censo.
       ⚠️ NO guarda dieta ni consistencia —se asignan por comanda— y no hay cama.
       Reingreso: se REACTIVA la misma fila, por eso `admitted_at` se pisa.
       Los obligatorios se validan en el servicio, no aquí: bases ya creadas. */
    `IF OBJECT_ID('patients','U') IS NULL
     CREATE TABLE patients (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       client_id       INT NOT NULL,
       name            NVARCHAR(255) NOT NULL,
       birth_date      DATE,
       department      NVARCHAR(255),
       active          INT NOT NULL DEFAULT 1,
       admitted_at     DATE,
       discharge_date  DATE,            -- baja PROGRAMADA
       discharge_time  NVARCHAR(5),     -- hora de salida 'HH:MM'; NULL = no come ese día
       discharged_at   DATE,            -- baja efectiva
       notes           NVARCHAR(MAX),
       created_by      INT,
       created_by_name NVARCHAR(100),
       created_at      DATETIME DEFAULT GETDATE(),
       updated_at      DATETIME
     )`,
    /* Cargos de facturación: 1 comanda → N cargos. `qty` existe porque una
       DOBLE CHAROLA es dos veces el MISMO servicio, no dos servicios.
       El precio se CONGELA: el catálogo cambia por contrato. */
    `IF OBJECT_ID('comanda_services','U') IS NULL
     CREATE TABLE comanda_services (
       id            INT IDENTITY(1,1) PRIMARY KEY,
       comanda_id    INT NOT NULL REFERENCES comandas(id),
       service_name  NVARCHAR(255) NOT NULL,
       service_price DECIMAL(10,2) NOT NULL DEFAULT 0,
       qty           INT NOT NULL DEFAULT 1,
       created_at    DATETIME DEFAULT GETDATE()
     )`,
    // Metadatos para cargas/migraciones de datos de una sola vez (con bandera)
    `IF OBJECT_ID('app_meta','U') IS NULL
     CREATE TABLE app_meta (
       meta_key   NVARCHAR(100) PRIMARY KEY,
       meta_value NVARCHAR(MAX),
       created_at DATETIME DEFAULT GETDATE()
     )`,

    // Bitácora / auditoría de acciones de administración (global).
    // client_id = empresa a la que pertenece el evento (NULL = evento global,
    // solo visible para super_admin). Ver server/lib/audit.js y routes/audit.js.
    `IF OBJECT_ID('audit_log','U') IS NULL
     CREATE TABLE audit_log (
       id             INT IDENTITY(1,1) PRIMARY KEY,
       created_at     DATETIME NOT NULL DEFAULT GETDATE(),
       actor_user_id  INT,
       actor_username NVARCHAR(100),
       actor_role     NVARCHAR(50),
       action         NVARCHAR(60) NOT NULL,
       entity_type    NVARCHAR(50),
       entity_id      INT,
       client_id      INT,
       summary        NVARCHAR(500),
       ip             NVARCHAR(64)
     )`,

    /* Recepción de charolas: una firma por (área, turno, día), al terminar.
       🚨 Dos tiempos: `signed_at` es el reloj del DISPOSITIVO (captura offline)
       y `created_at` el sello del servidor. Ver CLAUDE.md → Recepción. */
    `IF OBJECT_ID('tray_receipts','U') IS NULL
     CREATE TABLE tray_receipts (
       id                INT IDENTITY(1,1) PRIMARY KEY,
       client_id         INT NOT NULL,
       service_date      DATE NOT NULL,
       meal              NVARCHAR(20) NOT NULL,
       department        NVARCHAR(255) NOT NULL,
       patients          INT,                  -- censo activo del área (foto al momento)
       sent              INT NOT NULL,          -- CHAROLAS enviadas (doble charola = 2)
       received          INT NOT NULL,          -- lo que confirma el encargado
       reason            NVARCHAR(500),         -- motivo si received <> sent
       received_by       NVARCHAR(150) NOT NULL,-- nombre tecleado por quien recibe
       signature         NVARCHAR(MAX),         -- firma en pantalla (data URI)
       delivered_by      INT,
       delivered_by_name NVARCHAR(100),
       signed_at         DATETIME,
       created_at        DATETIME DEFAULT GETDATE()
     )`,

    /* VALES (hospitales de formato simple): una cabecera por vale, con su FOLIO y la
       firma de quien autoriza, y N comandas ligadas por `comandas.vale_id`.
       `kind` = 'paciente' (líneas de piso/dieta) o 'foraneo' (cantidades por comida).
       `folio` se guarda ya FORMATEADO (<clients.code>-V00001): cambiar el código de la
       unidad después no reescribe lo emitido. La unicidad del consecutivo vive en la
       PROPIA tabla (no en un índice posterior que podría no crearse): con dos registros
       simultáneos, SQL Server rechaza uno (2627) y el servicio reintenta.
       La firma va aquí, no en cada comanda: un vale de 60 dietas no guarda 60 copias.
       Ver docs/BACKLOG.md → U20. */
    `IF OBJECT_ID('vales','U') IS NULL
     CREATE TABLE vales (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       client_id       INT NOT NULL,
       kind            NVARCHAR(10) NOT NULL,
       folio_num       INT NOT NULL,
       folio           NVARCHAR(50) NOT NULL,
       service_date    DATE NOT NULL,
       authorized_by   NVARCHAR(255) NOT NULL,   -- quien firma: es el «autorizado por»
       signature       NVARCHAR(MAX),            -- firma en pantalla (data URI)
       created_by      INT,
       created_by_name NVARCHAR(100),
       created_at      DATETIME DEFAULT GETDATE(),
       CONSTRAINT UQ_vales_folio UNIQUE (client_id, folio_num)
     )`,

    /* 🚨 Sin códigos de respaldo, perder el teléfono deja a super_admin fuera y
       nadie puede administrar usuarios. Hasheados y mostrados una sola vez. */
    `IF OBJECT_ID('user_recovery_codes','U') IS NULL
     CREATE TABLE user_recovery_codes (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       user_id    INT NOT NULL REFERENCES users(id),
       code_hash  NVARCHAR(255) NOT NULL,
       used_at    DATETIME NULL,
       created_at DATETIME DEFAULT GETDATE()
     )`,

    /* ── Aparatos de cobro de una unidad (terminal biométrica de red) ──────
       A qué equipo le habla el puente del kiosco. Ver COBRO-FACIAL.md.

       🚨 Tabla propia y NO columnas en clients, por dos razones: la IP de un
       aparato no es un ajuste de la unidad —es un aparato, y una unidad podría
       tener DOS (dos puertas, dos comedores), cosa que columnas no admiten— y
       clients ya son 23 columnas (la tabla-dios del BACKLOG §6.9).

       🔑 `tipo` es el FABRICANTE/protocolo, y decide qué adaptador usa el
       puente. Hoy solo existe 'hikvision-isapi'; el día del Suprema entra otro
       sin tocar CafeteriaMS. Viaja al puente a propósito aunque hoy lo ignore: el
       puente se instala máquina por máquina, así que cambiarle el contrato
       después obliga a reinstalarlo en cada kiosco — el mismo problema que las
       URLs fijas de los kioscos.

       🔑 `minors` es qué cuenta como cobro en ESE aparato: '75' rostro, '38'
       huella (medido contra el DS-K1T342MFWX-E1 el 20-sep-2026), '75,38' los
       dos. Que sea dato y no código es lo que permite que una unidad cobre por
       huella con el mismo equipo sin desplegar nada.

       ⚠️ `clave` es la del aparato, y hoy solo existe la cuenta admin: abre
       enrolar, borrar y la puerta. Lo que la acota es el enlace aislado, no
       esta tabla. Ver COBRO-FACIAL.md → La credencial del lector. */
    `IF OBJECT_ID('client_devices','U') IS NULL
     CREATE TABLE client_devices (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       client_id  INT NOT NULL REFERENCES clients(id),
       tipo       NVARCHAR(40)  NOT NULL DEFAULT 'hikvision-isapi',
       ip         NVARCHAR(64)  NOT NULL,
       puerto     INT           NOT NULL DEFAULT 80,
       usuario    NVARCHAR(64)  NOT NULL,
       clave      NVARCHAR(128) NULL,
       minors     NVARCHAR(64)  NOT NULL DEFAULT '75',
       active     INT           NOT NULL DEFAULT 1,
       created_at DATETIME DEFAULT GETDATE()
     )`,

    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_audit_log_created')
     CREATE INDEX IX_audit_log_created ON audit_log (created_at DESC)`,
    `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_audit_log_client')
     CREATE INDEX IX_audit_log_client ON audit_log (client_id)`,
    // ── Hospitales: ventana de cada servicio para el límite de captura ──
    // start_time = hora a la que abre el servicio; lead_minutes = cuánto antes
    // se cierra la captura (60 = 1 hora antes). Por empresa.
    `IF OBJECT_ID('meal_windows','U') IS NULL
     CREATE TABLE meal_windows (
       id           INT IDENTITY(1,1) PRIMARY KEY,
       client_id    INT NOT NULL,
       meal         NVARCHAR(20) NOT NULL,
       start_time   NVARCHAR(5) NOT NULL,
       lead_minutes INT NOT NULL DEFAULT 60,
       CONSTRAINT UQ_meal_windows UNIQUE (client_id, meal)
     )`,

    // ════════════════════════════════════════════════════════════════
    // RETAIL (tiendita / pick & go) — type='retail'
    // Esquema compartido entre la app CafeteriaMS (dueña: gestiona productos,
    // inventario y menús) y la futura app Pick & Go (consumidor: lee
    // disponibilidad, registra consumers y crea orders). Esta app CafeteriaMS es
    // la DUEÑA de las migraciones; Pick & Go solo consume estas tablas.
    // ════════════════════════════════════════════════════════════════

    // Catálogo de la tiendita (con inventario)
    `IF OBJECT_ID('products','U') IS NULL
     CREATE TABLE products (
       id          INT IDENTITY(1,1) PRIMARY KEY,
       client_id   INT NOT NULL REFERENCES clients(id),
       name        NVARCHAR(255) NOT NULL,
       description NVARCHAR(MAX),
       category    NVARCHAR(100),
       price       DECIMAL(10,2) NOT NULL DEFAULT 0,
       stock       INT NOT NULL DEFAULT 0,
       active      INT NOT NULL DEFAULT 1,
       created_at  DATETIME DEFAULT GETDATE()
     )`,

    // Menús del día (plato del día para Pick & Go)
    `IF OBJECT_ID('daily_menus','U') IS NULL
     CREATE TABLE daily_menus (
       id           INT IDENTITY(1,1) PRIMARY KEY,
       client_id    INT NOT NULL REFERENCES clients(id),
       service_date DATE NOT NULL,
       name         NVARCHAR(255) NOT NULL,
       description  NVARCHAR(MAX),
       price        DECIMAL(10,2) NOT NULL DEFAULT 0,
       available    INT NOT NULL DEFAULT 1,
       created_at   DATETIME DEFAULT GETDATE()
     )`,

    // Consumidores de Pick & Go (login propio de la app aparte)
    `IF OBJECT_ID('consumers','U') IS NULL
     CREATE TABLE consumers (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       client_id  INT REFERENCES clients(id),
       name       NVARCHAR(255) NOT NULL,
       email      NVARCHAR(255),
       phone      NVARCHAR(50),
       password   NVARCHAR(255) NOT NULL,
       active     INT NOT NULL DEFAULT 1,
       created_at DATETIME DEFAULT GETDATE()
     )`,

    // Pedidos / ventas (pos directo o pick & go). Pago en el momento.
    `IF OBJECT_ID('orders','U') IS NULL
     CREATE TABLE orders (
       id             INT IDENTITY(1,1) PRIMARY KEY,
       client_id      INT NOT NULL REFERENCES clients(id),
       consumer_id    INT REFERENCES consumers(id),
       status         NVARCHAR(20) NOT NULL DEFAULT 'pendiente',
       source         NVARCHAR(20) NOT NULL DEFAULT 'pos',
       payment_method NVARCHAR(20) NOT NULL DEFAULT 'efectivo',
       total          DECIMAL(10,2) NOT NULL DEFAULT 0,
       created_at     DATETIME DEFAULT GETDATE()
     )`,

    // Líneas del pedido (denormalizadas: protegen el histórico si cambia
    // el producto/menú). item_type = 'product' | 'menu'.
    `IF OBJECT_ID('order_items','U') IS NULL
     CREATE TABLE order_items (
       id         INT IDENTITY(1,1) PRIMARY KEY,
       order_id   INT NOT NULL REFERENCES orders(id),
       item_type  NVARCHAR(20) NOT NULL,
       item_id    INT,
       name       NVARCHAR(255) NOT NULL,
       quantity   INT NOT NULL DEFAULT 1,
       unit_price DECIMAL(10,2) NOT NULL DEFAULT 0,
       subtotal   DECIMAL(10,2) NOT NULL DEFAULT 0
     )`,

    // Desglose del menú del día por tiempo (plato fuerte, guarnición, postre…).
    // La app Pick & Go la LEE para que el comensal arme su menú; CafeteriaMS la administra.
    // course = texto controlado: 'plato_fuerte'|'guarnicion'|'postre'|'entrada'|'bebida'|'sopa'
    // (Pick & Go mapea esas etiquetas y cae al valor crudo si se agrega otra).
    // La elección se guarda denormalizada en order_items.name; no toca order_items.
    `IF OBJECT_ID('daily_menu_options','U') IS NULL
     CREATE TABLE daily_menu_options (
       id            INT IDENTITY(1,1) PRIMARY KEY,
       daily_menu_id INT NOT NULL REFERENCES daily_menus(id),
       course        NVARCHAR(50)  NOT NULL,
       name          NVARCHAR(255) NOT NULL,
       sort          INT DEFAULT 0,
       active        INT DEFAULT 1,
       created_at    DATETIME DEFAULT GETDATE()
     )`,

    // Retail: corte de turno / cierre de caja por día y tiendita. Un día con
    // corte queda bloqueado para nuevas ventas. Guarda Z + conteo de efectivo.
    `IF OBJECT_ID('shift_closes','U') IS NULL
     CREATE TABLE shift_closes (
       id              INT IDENTITY(1,1) PRIMARY KEY,
       client_id       INT NOT NULL REFERENCES clients(id),
       business_date   DATE NOT NULL,
       closed_at       DATETIME DEFAULT GETDATE(),
       closed_by       INT,
       closed_by_name  NVARCHAR(100),
       total_orders    INT NOT NULL DEFAULT 0,
       total_efectivo  DECIMAL(10,2) NOT NULL DEFAULT 0,
       total_tarjeta   DECIMAL(10,2) NOT NULL DEFAULT 0,
       total           DECIMAL(10,2) NOT NULL DEFAULT 0,
       iva             DECIMAL(10,2) NOT NULL DEFAULT 0,
       cash_counted    DECIMAL(10,2) NOT NULL DEFAULT 0,
       cash_diff       DECIMAL(10,2) NOT NULL DEFAULT 0,
       CONSTRAINT UQ_shift_closes UNIQUE (client_id, business_date)
     )`,
  ];

  for (const q of tables) {
    await pool.request().query(q);
  }

  /* ── employees: `facial_user_id` → `external_employee_id`, y fuera `biometric_id`
     (sep-2026) ───────────────────────────────────────────────────────────────
     🚨 VA ANTES DE LAS MIGRACIONES DE COLUMNA. Si `addColIfMissing` corriera
     primero crearía `external_employee_id` VACÍA y el renombre fallaría por
     nombre ocupado: la base acabaría con las dos columnas y el dato en la que
     el cobro ya no lee.

     Por qué el renombre: la columna guarda "el id que la persona tiene en el
     aparato externo". Nació atada al lector facial y con ese nombre el
     siguiente aparato habría pedido otra columna — dos campos significando lo
     mismo, y un cobro leyendo el que no era.

     `biometric_id` se elimina: era un placeholder del esquema original que
     NUNCA se llenó (la plantilla real vive en `biometric_template`, porque no
     cabía en NVARCHAR(100)). `employees` es SOLO de CafeteriaMS —ver docs/ESQUEMA.sql—
     así que ni el renombre ni el borrado tocan a Pick & Go.

     ⚠️ El índice se BORRA y se vuelve a crear, no se renombra con la columna:
     es FILTRADO y su predicado menciona el nombre viejo. Renombrar la columna
     debajo de un índice filtrado deja el predicado en terreno dudoso; tirarlo y
     dejar que el bloque de índices lo cree con el nombre nuevo es determinista.
     Todo idempotente: en una base nueva no hay nada que renombrar. */
  await pool.request().query(`
    IF EXISTS (SELECT 1 FROM sys.indexes WHERE name='UQ_employees_facial'
                 AND object_id=OBJECT_ID('employees'))
      DROP INDEX UQ_employees_facial ON employees;

    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='employees' AND COLUMN_NAME='facial_user_id')
       AND NOT EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                        WHERE TABLE_NAME='employees' AND COLUMN_NAME='external_employee_id')
      EXEC sp_rename 'employees.facial_user_id', 'external_employee_id', 'COLUMN';

    IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                WHERE TABLE_NAME='employees' AND COLUMN_NAME='biometric_id')
      ALTER TABLE employees DROP COLUMN biometric_id;
  `);

  // Migraciones de columnas
  /* Default 0 = sin fila es permiso. En 1 se invierte: es para servicios de un
     grupo acotado (Sores) donde un alta nueva no debe heredar el acceso. */
  await addColIfMissing('client_services', 'requires_access', 'INT NOT NULL DEFAULT 0');
  /* Servicios de la unidad que cuentan como UNO para el límite diario (p. ej. la
     cena partida en dos por cruzar la medianoche). NULL = cuenta aparte, como
     siempre. Ver CLAUDE.md → Grupo de consumo y día operativo. */
  await addColIfMissing('client_services', 'consumption_group', 'NVARCHAR(30) NULL');
  /* Hora (0-23) en que EMPIEZA el día operativo para los servicios agrupados.
     0 = día calendario. Solo afecta al conteo del grupo, nada más. */
  await addColIfMissing('clients',   'operating_day_start', 'INT NOT NULL DEFAULT 0');
  await addColIfMissing('clients',   'silent_print',    'INT NOT NULL DEFAULT 1');
  /* ¿Se imprime ticket al cobrar? Demo Company A tiene térmica pero la usa para
     retail, no para el comedor. Default 1: quien ya imprimía sigue igual. */
  await addColIfMissing('clients',   'print_ticket',    'INT NOT NULL DEFAULT 1');
  await addColIfMissing('clients',   'timezone_offset', 'INT NOT NULL DEFAULT -6');
  await addColIfMissing('clients',   'type',            "NVARCHAR(20) NOT NULL DEFAULT 'comedor'");
  await addColIfMissing('clients',   'code',            'NVARCHAR(50)');
  await addColIfMissing('clients',   'group_name',      'NVARCHAR(255)');
  await addColIfMissing('clients',   'state',           'NVARCHAR(100)');
  await addColIfMissing('purchases', 'client_name',     'NVARCHAR(255)');
  /* Idempotencia del cobro: la terminal manda una clave por intento y la repite.
     ⚠️ El anti-duplicado de 60 s no la sustituye — no cubre una cola que
     sincroniza horas después. */
  await addColIfMissing('purchases', 'client_request_id', 'NVARCHAR(64) NULL');
  /* 🚨 CUÁNDO SE COBRÓ, no cuándo se escribió la fila: uno encolado a las 19:50
     que sube a las 00:10 quedaría en el día siguiente, fuera del reporte y con
     el límite mal contado. NULL = cobro en línea. Ver CLAUDE.md. */
  await addColIfMissing('purchases', 'captured_at',       'DATETIME NULL');
  /* Cobro por encima del límite. Solo desde /cobro/sync: en línea el límite
     sigue rechazando. Se marca en vez de descartarse — decisión de Finanzas,
     ago-2026. Ver CLAUDE.md → Cobros excedentes. */
  await addColIfMissing('purchases', 'over_limit',        'INT NOT NULL DEFAULT 0');
  /* `rfid_code` NOT NULL → NULL (sep-2026). La columna nació obligatoria y sin
     default, así que dejar de escribirla habría hecho fallar TODO `INSERT` de
     cobro — la unidad sin poder cobrar, en línea y por la cola.
     🚨 Va aquí Y en el `CREATE TABLE`: tocar solo uno deja una base nueva con la
     definición vieja mientras la existente ya cambió, y el defecto aparecería el
     día del despliegue. Es el patrón de `moneyCol`.
     ⚠️ Se repite el tipo completo: un `ALTER COLUMN` sin él lo dejaría en
     `NVARCHAR(1)` y truncaría el identificador. Guardado por `IS_NULLABLE` para
     no reescribir la metadata en cada arranque. */
  try {
    await pool.request().query(`
      IF EXISTS (SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
                  WHERE TABLE_NAME='purchases' AND COLUMN_NAME='rfid_code'
                    AND IS_NULLABLE='NO')
        ALTER TABLE purchases ALTER COLUMN rfid_code NVARCHAR(100) NULL;
    `);
  } catch (e) {
    // Falla suave: seguir NOT NULL es el estado de ayer, y hoy se sigue
    // escribiendo la columna. Tumbar el arranque sería peor.
    console.error('⚠️  No se pudo volver nullable purchases.rfid_code:', e.message);
  }
  // Revocación de sesión: sube al cambiar contraseña; /auth/renew lo compara.
  await addColIfMissing('users',     'token_version',      'INT NOT NULL DEFAULT 0');
  // Control de acceso por cuenta. Ver CLAUDE.md → Control de usuarios.
  await addColIfMissing('users',     'failed_attempts',    'INT NOT NULL DEFAULT 0');
  await addColIfMissing('users',     'locked_until',       'DATETIME NULL');
  await addColIfMissing('users',     'password_changed_at','DATETIME NULL');
  await addColIfMissing('users',     'last_login_at',      'DATETIME NULL');
  await addColIfMissing('users',     'last_seen_at',       'DATETIME NULL');
  await addColIfMissing('users',     'last_ip',            'NVARCHAR(64) NULL');
  /* COLACIONES: se piden por CANTIDAD y por área, no por paciente (así llega el
     papel firmado). `bulk_qty` marca la fila como "N raciones" en vez de una
     comanda individual; NULL = comanda normal. Ver CLAUDE.md → Colaciones. */
  await addColIfMissing('comandas', 'bulk_qty', 'INT NULL');
  // Servicio con el que factura una colación (del catálogo de la unidad).
  await addColIfMissing('clients', 'charge_colacion_service', 'NVARCHAR(255) NULL');
  /* Áreas que siempre van dobles (pediatría: paciente + acompañante). Lista
     configurable y no `if (area === 'UMAE')`. Ver CLAUDE.md. */
  await addColIfMissing('clients', 'charge_double_areas', 'NVARCHAR(MAX) NULL');
  /* Voz de quien RECIBE, siempre opcional. Separado de `reason`, que explica
     una diferencia y es obligatorio: juntarlos ensuciaría ese dato. */
  await addColIfMissing('tray_receipts', 'notes', 'NVARCHAR(500) NULL');
  /* Servicios por cantidad que no son colación. `bulk_concept` dice cuál es:
     Cocina necesita saber qué preparar y facturación con qué cobrarlo.
     ⏳ PROVISIONAL: se une con `charge_colacion_service` al definirse el ticket. */
  await addColIfMissing('comandas', 'bulk_concept', 'NVARCHAR(60) NULL');
  await addColIfMissing('clients',  'charge_bulk_map', 'NVARCHAR(MAX) NULL');
  /* Cuentas NOMINALES. Ambas nullable: los KIOSCOS no son personas y no llevan
     ninguna de las dos. Qué rol exige nombre lo dice shared/permissions.json
     (`tipo`), no un CHECK: los roles ya viven en demasiados lugares. */
  await addColIfMissing('users',     'full_name',          'NVARCHAR(150) NULL');
  await addColIfMissing('users',     'email',              'NVARCHAR(255) NULL');
  /* 🚨 `mfa_secret` se guarda al iniciar el enrolamiento, pero `mfa_enabled`
     solo se prende con un código válido: prenderlo antes dejaría fuera a quien
     cierre la pestaña sin escanear. `mfa_last_step` impide reusar un código. */
  await addColIfMissing('users',     'mfa_secret',         'NVARCHAR(64) NULL');
  await addColIfMissing('users',     'mfa_enabled',        'INT NOT NULL DEFAULT 0');
  await addColIfMissing('users',     'mfa_last_step',      'BIGINT NULL');
  await addColIfMissing('users',     'mfa_enrolled_at',    'DATETIME NULL');
  await addColIfMissing('employees', 'biometric_template', 'NVARCHAR(MAX)');
  /* 🚨 El id que el empleado tiene en el APARATO EXTERNO que lo identifica (hoy
     el lector de reconocimiento facial, que asigna su propio consecutivo al
     enrolar la cara). NO es el número de empleado: son dos espacios de
     numeración distintos que pueden coincidir por casualidad — el número de CafeteriaMS
     es campo libre, así que el 5 del lector puede ser el empleado 8.
     ⛔ Aquí NO se guarda ningún dato biométrico: el match lo hace el aparato y
     la cara se queda en él. Esto es solo la llave.
     🔑 El nombre es GENÉRICO a propósito: nació como `facial_user_id` y se
     renombró (sep-2026) para que el siguiente aparato no necesite otra columna
     —que es como se acaba con dos campos que significan lo mismo y un cobro
     leyendo el que no era. Ver CLAUDE.md → Reconocimiento facial. */
  await addColIfMissing('employees', 'external_employee_id', 'NVARCHAR(32) NULL');
  await addColIfMissing('employees', 'email',           'NVARCHAR(255)');
  await addColIfMissing('employees', 'department',      'NVARCHAR(255)');
  await addColIfMissing('employees', 'position',        'NVARCHAR(255)');
  // Retail: inventario mínimo por producto (para la alerta de stock bajo) e IVA
  await addColIfMissing('products',  'min_stock',       'INT NOT NULL DEFAULT 0');
  await addColIfMissing('products',  'tax_rate',        'INT NOT NULL DEFAULT 16');
  // IVA congelado por línea de venta (histórico exacto; 0 en ventas viejas)
  await addColIfMissing('order_items', 'tax_rate',      'INT NOT NULL DEFAULT 0');
  /* Idempotencia del POS: un timeout no puede producir dos ventas ni descontar
     el inventario dos veces. En retail no había NADA que lo protegiera.
     ⚠️ `orders` la comparte Pick & Go, que no manda la clave: por eso es NULL y
     el índice va FILTRADO. Agregar columnas a una tabla compartida es seguro;
     renombrar o borrar rompe la otra app. */
  await addColIfMissing('orders', 'client_request_id', 'NVARCHAR(64) NULL');
  /* ¿El gestor de esta unidad ve el consumo POR PERSONA en pantalla? Default 0.
     No es información nueva —ya va nombre por nombre en el Cierre de Mes que
     recibe cada mes— pero pasa de un archivo mensual a consultable siempre, y
     eso se pacta por unidad. Petición de Demo Company A (sep-2026), que lo tenía en
     el sistema anterior. */
  await addColIfMissing('clients', 'shows_employee_detail', 'INT NOT NULL DEFAULT 0');
  // Retail: hora de cierre de turno por tiendita (auto-corte). Default 22:00.
  await addColIfMissing('clients',     'close_time',    "NVARCHAR(5) NOT NULL DEFAULT '22:00'");

  // Comandas: modo de captura por unidad hospital. 'simple' (cama+dieta) o
  // 'detailed' (Demo Company C: paciente, nacimiento, área, consistencia, doble ración/charola).
  await addColIfMissing('clients',   'comanda_mode', "NVARCHAR(20) NOT NULL DEFAULT 'simple'");
  // Formato de ticket de comanda por unidad. NULL/'auto' = derivar del contenido
  // (cama vs paciente). Ver client/src/config/ticketTemplates.js.
  await addColIfMissing('clients',   'ticket_template', 'NVARCHAR(20) NULL');
  // Dietas por unidad: NULL = catálogo global (legado). Con client_id = propias de esa unidad.
  await addColIfMissing('diets',     'client_id',    'INT NULL');
  // ¿La unidad administra su PROPIO catálogo de dietas? 0 = usa el global
  // estandarizado (default: los clientes grandes no lo tocan). 1 = cliente
  // particular (ej. Demo Company C) cuyo admin_empresa gestiona sus dietas.
  // Sin esto, cualquier gestor de hospital podría crear una dieta propia y su
  // unidad dejaría de usar el catálogo global (el picker usa fallback).
  await addColIfMissing('clients',   'manages_diets', 'INT NOT NULL DEFAULT 0');
  // ¿El HORARIO asigna el tiempo de comida? 0 = el capturista lo elige y se le
  // bloquea si la ventana cerró (comportamiento de siempre). 1 = lo asigna el
  // reloj (petición de Demo Company C: capturar 11:00 → cuenta para comida).
  // Va por UNIDAD y no por `comanda_mode`: el formato detallado es general y
  // otros clientes pueden usarlo sin querer esta regla.
  await addColIfMissing('clients',   'auto_meal',     'INT NOT NULL DEFAULT 0');
  // ¿La unidad lleva CENSO de pacientes? 0 = captura comanda por comanda (todos
  // hoy). 1 = padrón de internados del que salen las comandas propuestas.
  // Va por unidad por la misma razón que auto_meal: se pactó con Demo Company C.
  await addColIfMissing('clients',   'uses_census',   'INT NOT NULL DEFAULT 0');
  // Cómo imprime la COCINA de esta unidad: 'thermal' (ticket 80mm por QZ Tray,
  // default histórico) o 'label' (hoja 3×5 en impresora normal, ej. Demo Company C).
  // Sin esto, las cocinas de etiqueta veían el aviso de "no se detecta QZ Tray"
  // aunque no lo usen.
  await addColIfMissing('clients',   'kitchen_print_mode', "NVARCHAR(20) NOT NULL DEFAULT 'thermal'");
  /* Cargo automático al confirmar el censo. Los nombres se guardan, NO se
     codifican: el catálogo cambia por contrato. Ver CLAUDE.md. */
  await addColIfMissing('clients',   'auto_charge',           'INT NOT NULL DEFAULT 0');
  await addColIfMissing('clients',   'charge_base_service',   'NVARCHAR(255) NULL');
  /* Mapa JSON opción de doble porción → servicio facturable. Varios conceptos
     pueden caer en el MISMO servicio: ahí se agrupan y `qty` suma. Una opción
     sin entrada no factura. */
  await addColIfMissing('clients',   'charge_extras_map',     'NVARCHAR(MAX) NULL');
  /* Cómo parte el mes en semanas el entregable de conciliación:
     'lunes' = lunes a domingo, recortadas al mes (default, el resto de clientes)
     'mes'   = bloques 1-7, 8-14, 15-21, 22-fin (formato de Demo Company C; el último
               absorbe el resto en vez de generar una quinta semana corta). */
  await addColIfMissing('clients',   'week_mode', "NVARCHAR(20) NOT NULL DEFAULT 'lunes'");
  /* Identidad visual de SUS reportes Excel: logo y paleta. Apunta a una entrada
     de BRANDS en lib/excelBrand.js ('operador' por default). Existe para que el
     entregable de un cliente se lea como propio sin sembrar condicionales. */
  await addColIfMissing('clients',   'report_brand', "NVARCHAR(40) NOT NULL DEFAULT 'operador'");
  // Revisión de comandas: quién y cuándo confirmó. NO va a la bitácora — se
  // escribe una vez y no se pisa, y son decenas al día (taparían la
  // administración). Mismo criterio que created_by / label_printed_at.
  await addColIfMissing('comandas',  'confirmed_by',      'INT NULL');
  await addColIfMissing('comandas',  'confirmed_by_name', 'NVARCHAR(100) NULL');
  await addColIfMissing('comandas',  'confirmed_at',      'DATETIME NULL');
  await addColIfMissing('comandas',  'patient_id',        'INT NULL');
  // VALE: comida extraordinaria que el hospital autoriza por escrito y captura
  // el ADC (alta de urgencia fuera de la ventana). El papel NO tiene folio —
  // solo firma y quién autorizó—, así que esa persona es la única forma de
  // reconciliar el cargo contra el documento. `IS NOT NULL` = es un vale.
  await addColIfMissing('comandas',  'vale_authorized_by', 'NVARCHAR(255) NULL');
  // Liga cada comanda de un vale con su cabecera (folio + firma). NULL = no es de un vale con folio.
  await addColIfMissing('comandas',  'vale_id', 'INT NULL');
  // Campos de la comanda detallada
  await addColIfMissing('comandas',  'patient_name',   'NVARCHAR(255)');
  await addColIfMissing('comandas',  'birth_date',     'DATE');
  await addColIfMissing('comandas',  'department',     'NVARCHAR(255)');
  await addColIfMissing('comandas',  'consistency',    'NVARCHAR(255)');
  await addColIfMissing('comandas',  'double_portion', 'NVARCHAR(100)');  // 'fruta,proteina' etc.
  await addColIfMissing('comandas',  'double_tray',    'INT NOT NULL DEFAULT 0');
  // Impresión de etiquetas: marca cuándo se imprimió (NULL = aún no impresa).
  // El botón "Imprimir nuevas" toma solo las NULL; reimprimir es manual.
  await addColIfMissing('comandas',  'label_printed_at', 'DATETIME NULL');
  // Hora de salida del paciente el día de su baja programada. NULL conserva el
  // comportamiento viejo: ese día ya no recibe ninguna comida.
  await addColIfMissing('patients', 'discharge_time', 'NVARCHAR(5) NULL');

  /* 🚨 Dinero en DECIMAL, no FLOAT: FLOAT es binario y SUM() sobre miles de
     renglones deja centavos de deriva — justo en el Cierre de Mes y el IVA de
     Ventas, que se facturan y se declaran. */
  for (const [t, c] of [
    ['service_types', 'price'],       ['purchases',   'price'],
    ['products',      'price'],       ['daily_menus', 'price'],
    ['orders',        'total'],
    ['order_items',   'unit_price'],  ['order_items', 'subtotal'],
    ['shift_closes',  'total_efectivo'], ['shift_closes', 'total_tarjeta'],
    ['shift_closes',  'total'],          ['shift_closes', 'iva'],
    ['shift_closes',  'cash_counted'],   ['shift_closes', 'cash_diff'],
  ]) await moneyCol(t, c);

  // ⚠️ `comandas.service_name` / `service_price` YA NO SE CREAN. La facturación
  // vive en `comanda_services` (varios cargos con cantidad). Se migran y se
  // borran más abajo, después del backfill.

  // Migración: número de empleado único SOLO entre activos.
  // Antes era UNIQUE(employee_number, client_id) total, lo que impedía reusar
  // el número de un empleado dado de baja para una persona nueva. Lo cambiamos
  // por un índice único filtrado a active=1: así un número liberado puede ir a
  // alguien nuevo mientras el viejo queda inactivo (con su historial aparte).
  // Idempotente: el constraint total ya garantiza que no hay duplicados activos.
  await pool.request().query(`
    IF EXISTS (
      SELECT 1 FROM sys.key_constraints
      WHERE name='UQ_employees' AND parent_object_id=OBJECT_ID('employees')
    )
      ALTER TABLE employees DROP CONSTRAINT UQ_employees;
    IF NOT EXISTS (
      SELECT 1 FROM sys.indexes
      WHERE name='UX_employees_active_number' AND object_id=OBJECT_ID('employees')
    )
      CREATE UNIQUE INDEX UX_employees_active_number
        ON employees(employee_number, client_id) WHERE active=1;
  `);

  // Migración: service_date con backfill — no usa addColIfMissing porque necesita
  // inicializar las filas existentes al día de captura.
  await pool.request().query(`
    IF NOT EXISTS (
      SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_NAME='comandas' AND COLUMN_NAME='service_date'
    )
    BEGIN
      ALTER TABLE comandas ADD service_date DATE;
      EXEC('UPDATE comandas SET service_date = CAST(created_at AS DATE) WHERE service_date IS NULL');
    END
  `);

  // Limpieza: se retira clients_temp. El entorno de pruebas ahora usa una
  // base de datos copiada/aislada, no una tabla aparte. DROP idempotente.
  await pool.request().query(`
    IF OBJECT_ID('clients_temp','U') IS NOT NULL DROP TABLE clients_temp
  `);

  // Migración: agregar los roles 'adc', 'comandas' y 'cocina' al CHECK de users.role.
  // Reconcilia ambas líneas (master trajo 'adc', pruebas 'comandas'). El CHECK
  // original es anónimo; lo localizamos por su definición y lo reemplazamos por
  // uno con nombre que incluye ambos roles. Dispara si falta CUALQUIERA de los
  // dos (así un entorno que ya tenía solo comandas o solo adc queda al día).
  // Idempotente.
  await pool.request().query(`
    DECLARE @cn SYSNAME;
    SELECT @cn = cc.name
      FROM sys.check_constraints cc
     WHERE cc.parent_object_id = OBJECT_ID('users')
       AND cc.definition LIKE '%role%'
       AND (cc.definition NOT LIKE '%adc%' OR cc.definition NOT LIKE '%comandas%'
            OR cc.definition NOT LIKE '%cocina%' OR cc.definition NOT LIKE '%super_consulta%');
    IF @cn IS NOT NULL
    BEGIN
      EXEC('ALTER TABLE users DROP CONSTRAINT ' + @cn);
      ALTER TABLE users ADD CONSTRAINT CK_users_role
        CHECK (role IN ('super_admin','super_consulta','admin_empresa','scanner','cocina','adc','comandas'));
    END
  `);

  /* Migración de UNA SOLA VEZ: el rol `cocina` nace de separar lo que `scanner`
     hacía en hospital. En una unidad de hospital el Scanner nunca se mostró, así
     que sus cuentas `scanner` eran terminales de cocina; con `scanner` = solo
     comedor, sin esto quedarían sin ninguna pantalla.
     🚨 Solo unidades que son EXACTAMENTE 'hospital': en una unidad dual
     ('comedor,hospital') una cuenta scanner es ambigua y la reasigna el
     administrador desde Usuarios.
     Va DESPUÉS de la migración del CHECK (el UPDATE violaría la regla vigente
     si 'cocina' aún no estuviera) y guardada por bandera: si alguien vuelve a
     poner un scanner en un hospital, esto no lo toca otra vez.
     Las sesiones abiertas toman el rol nuevo en su siguiente renovación. */
  const cocinaMigrada = await getAsync(`SELECT 1 AS x FROM app_meta WHERE meta_key='cocina_role_v1'`)
  if (!cocinaMigrada) {
    const aMigrar = await getAsync(
      `SELECT COUNT(*) AS n FROM users
        WHERE role='scanner' AND client_id IN (SELECT id FROM ${CLIENTS_TABLE} WHERE type='hospital')`)
    await runAsync(
      `UPDATE users SET role='cocina'
        WHERE role='scanner' AND client_id IN (SELECT id FROM ${CLIENTS_TABLE} WHERE type='hospital')`)
    await runAsync(`INSERT INTO app_meta (meta_key, meta_value) VALUES ('cocina_role_v1', ?)`,
      [new Date().toISOString()])
    console.log(`✅ ${aMigrar?.n ?? 0} cuenta(s) scanner de unidades hospital pasadas al rol cocina`)
  }

  /* Migración: el CHECK de client_scan_methods.method admite 'external_device'.
     Reemplaza a la migración anterior, que agregaba 'facial' — ver el CREATE
     TABLE para por qué se renombró.

     🚨 Las tres operaciones van JUNTAS y en este orden: soltar el CHECK, mover
     las filas, poner el nuevo. Actualizar antes de soltarlo viola la regla
     vigente y la migración truena a media base.

     🚨 Y la detección tuvo que cambiar de '%facial%' a '%external_device%'. Con
     la anterior, una base NUEVA —creada ya con el CHECK bueno, que no menciona
     'facial'— habría casado el filtro y este bloque le habría puesto encima el
     CHECK VIEJO. Una migración que degrada lo que acaba de crearse no la
     detecta ninguna prueba: la base nueva se ve bien hasta el primer INSERT.

     Idempotente y segura en los tres estados posibles: base nueva, base con el
     CHECK viejo y base ya migrada. */
  await pool.request().query(`
    DECLARE @cs SYSNAME;
    SELECT @cs = cc.name
      FROM sys.check_constraints cc
     WHERE cc.parent_object_id = OBJECT_ID('client_scan_methods')
       AND cc.definition LIKE '%method%'
       AND cc.definition NOT LIKE '%external_device%';
    IF @cs IS NOT NULL
    BEGIN
      EXEC('ALTER TABLE client_scan_methods DROP CONSTRAINT ' + @cs);
      UPDATE client_scan_methods SET method = 'external_device' WHERE method = 'facial';
      ALTER TABLE client_scan_methods ADD CONSTRAINT CK_scan_methods_method
        CHECK (method IN ('employee_number','biometric','external_device'));
    END
  `);

  // Carga de datos de EJEMPLO/semilla — SOLO en el entorno de pruebas (base
  // copiada y aislada). En PRODUCCIÓN nada de esto corre: la base arranca
  // limpia y las empresas, admins, dietas y métodos de cobro se dan de alta
  // desde la app conforme se necesiten. Lo único que se siembra siempre es
  // super_admin (acceso al sistema) — ver más abajo.
  const isPruebas = process.env.SEED_DEMO === 'true'

  // Seed empresas
  if (isPruebas) await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM clients WHERE name='Demo Company B')
      INSERT INTO clients (name) VALUES ('Demo Company B');
    IF NOT EXISTS (SELECT 1 FROM clients WHERE name='Demo Company C')
      INSERT INTO clients (name) VALUES ('Demo Company C');
    IF NOT EXISTS (SELECT 1 FROM clients WHERE name='Demo Company A')
      INSERT INTO clients (name) VALUES ('Demo Company A');
  `);

  // Reconciliación ÚNICA: etiqueta las empresas existentes con su código del
  // Excel maestro, CONSERVANDO su nombre y su admin. Así un futuro import las
  // reconoce por code y no las duplica. Guardado por bandera (idempotente).
  /* Migración ÚNICA del servicio que vivía en la comanda a comanda_services.
     Sin esto las comandas ya facturadas saldrían en CEROS al cambiar la fuente
     de verdad. Corre en los dos entornos: es esquema, no dato de ejemplo. */
  const cargosMigrados = await getAsync(`SELECT 1 AS x FROM app_meta WHERE meta_key='comanda_services_v1'`)
  const tieneLegado    = await colExists('comandas', 'service_name')
  if (!cargosMigrados) {
    // Una base nueva nace sin las columnas legado: no hay nada que migrar,
    // pero igual se marca la bandera para no reintentar en cada arranque.
    if (tieneLegado) {
      await runAsync(`
        INSERT INTO comanda_services (comanda_id, service_name, service_price, qty)
        SELECT id, service_name, COALESCE(service_price, 0), 1
          FROM comandas
         WHERE service_name IS NOT NULL AND LTRIM(RTRIM(service_name)) <> ''
           AND NOT EXISTS (SELECT 1 FROM comanda_services cs WHERE cs.comanda_id = comandas.id)`)
      console.log('✅ Servicios de comanda migrados a comanda_services')
    }
    await runAsync(`INSERT INTO app_meta (meta_key, meta_value) VALUES ('comanda_services_v1', ?)`,
      [new Date().toISOString()])
  }

  /* Borrado de las columnas legado. Va DESPUÉS del backfill a propósito: si se
     restaura un respaldo anterior a ago-2026, primero migra sus cargos y recién
     entonces las pierde. Nadie las lee ni las escribe desde el refactor. */
  if (tieneLegado) {
    await runAsync(`ALTER TABLE comandas DROP COLUMN service_name, service_price`)
    console.log('🧹 Columnas legado comandas.service_name/service_price eliminadas')
  }

  /* Índices. ⚠️ Van al FINAL: indexan columnas que agrega addColIfMissing
     (comandas.patient_id) y tablas creadas más abajo (orders). Ver CLAUDE.md → Índices. */
  const INDICES = [
    [`IX_comandas_client_fecha`,    `comandas (client_id, service_date DESC)`],
    [`IX_comandas_client_paciente`, `comandas (client_id, patient_id, service_date DESC)`],
    [`IX_comanda_services_comanda`, `comanda_services (comanda_id)`],
    [`IX_vales_client_fecha`,       `vales (client_id, service_date DESC)`],
    [`IX_comandas_vale`,            `comandas (vale_id) WHERE vale_id IS NOT NULL`],
    [`IX_patients_client_activo`,   `patients (client_id, active)`],
    [`IX_purchases_limite`,         `purchases (employee_id, service_type_id, status, created_at)`],
    [`IX_purchases_client_fecha`,   `purchases (client_id, created_at DESC)`],
    [`IX_orders_client_fecha`,      `orders (client_id, created_at DESC)`],
    [`IX_order_items_order`,        `order_items (order_id)`],
    /* 🚨 FILTRADO, no UNIQUE a secas: en SQL Server un UNIQUE compara los NULL
       entre sí y admite UNO solo, así que el segundo usuario sin correo —que
       serán casi todos— no se podría dar de alta. */
    [`UQ_users_email`, `users (email) WHERE email IS NOT NULL`, 'UNIQUE'],
    /* 🚨 FILTRADO por la misma razón que el correo: Pick & Go inserta ventas sin
       clave, y un UNIQUE a secas solo admitiría UNA fila con NULL. Es el índice
       el que hace cumplir la idempotencia — sin él, dos peticiones simultáneas
       con la misma clave crearían dos ventas. */
    [`UQ_orders_request`, `orders (client_id, client_request_id) WHERE client_request_id IS NOT NULL`, 'UNIQUE'],
    // Mismo patrón para el cobro de comedor: filtrado porque casi ninguna fila
    // histórica trae clave y un UNIQUE a secas solo admitiría UNA con NULL.
    [`UQ_purchases_request`, `purchases (client_id, client_request_id) WHERE client_request_id IS NOT NULL`, 'UNIQUE'],
    /* 🚨 Un aparato ACTIVO por unidad y tipo. El kiosco pide "mi lector" y se
       lleva uno solo: con dos filas activas se llevaría el que decidiera el
       plan de ejecución, que es exactamente el defecto de Sores (varios
       servicios en la misma franja sin ORDER BY) por otra puerta.
       FILTRADO por `active=1` para que las filas dadas de baja se conserven —
       son el historial de a qué aparato apuntó esta unidad. */
    [`UQ_client_devices_activo`, `client_devices (client_id, tipo) WHERE active = 1`, 'UNIQUE'],
    /* 🚨 Un id del aparato externo no puede apuntar a dos personas: si lo
       hiciera, el cobro no fallaría — le cobraría a la otra.
       FILTRADO por partida doble: por `IS NOT NULL` porque casi toda la
       plantilla no tiene correspondencia (un UNIQUE a secas admite un solo
       NULL), y por `active=1` porque el lector reusa consecutivos igual que se
       reusa el número de empleado — mismo criterio que UX_employees_active_number. */
    [`UQ_employees_external`,
     `employees (client_id, external_employee_id) WHERE external_employee_id IS NOT NULL AND active = 1`, 'UNIQUE'],
    [`IX_recovery_codes_user`, `user_recovery_codes (user_id)`],
    /* Una firma por área/turno/día: el encargado firma al terminar la entrega
       del área. El índice único impide capturarla dos veces. */
    [`UQ_tray_receipts`, `tray_receipts (client_id, service_date, meal, department)`, 'UNIQUE'],
  ]
  for (const [nombre, definicion, unico = ''] of INDICES) {
    try {
      await runAsync(
        `IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='${nombre}')
         CREATE ${unico} INDEX ${nombre} ON ${definicion}`)
    } catch (e) {
      // Es optimización, no correctitud: no debe impedir el arranque.
      console.warn(`⚠️  No se pudo crear el índice ${nombre}: ${e.message}`)
    }
  }

  const codesReconciled = await getAsync(`SELECT 1 AS x FROM app_meta WHERE meta_key='client_codes_v1'`)
  if (isPruebas && !codesReconciled) {
    await runAsync(`UPDATE clients SET code='DEMOA01' WHERE name='Demo Company A' AND (code IS NULL OR code='')`)
    await runAsync(`UPDATE clients SET code='DEMOB01'   WHERE name='Demo Company B'    AND (code IS NULL OR code='')`)
    await runAsync(`UPDATE clients SET code='DEMOC01'   WHERE name='Demo Company C' AND (code IS NULL OR code='')`)
    await runAsync(`INSERT INTO app_meta (meta_key, meta_value) VALUES ('client_codes_v1', ?)`,
      [new Date().toISOString()])
    console.log('✅ Empresas existentes reconciliadas con su código (Demo Company A/Demo Company B/Demo Company C)')
  }

  // Carga AUTOMÁTICA del catálogo de almacenes — SOLO en el entorno de pruebas
  // (base copiada y aislada). En producción NO corre: el alta de los 124 se
  // hace deliberadamente con el botón "Importar almacenes". Guardada por bandera.
  if (isPruebas) {
    const whsImported = await getAsync(`SELECT 1 AS x FROM app_meta WHERE meta_key='whs_import_v1'`)
    if (!whsImported) {
      try {
        const { importWarehouses } = require('./lib/importWarehouses')
        const r = await importWarehouses({ getAsync, runAsync, CLIENTS_TABLE })
        await runAsync(`INSERT INTO app_meta (meta_key, meta_value) VALUES ('whs_import_v1', ?)`,
          [new Date().toISOString()])
        console.log(`✅ [pruebas] Almacenes importados: ${r.created} creados, ${r.updated} actualizados`)
      } catch (e) {
        console.error('⚠️ [pruebas] No se pudo importar el catálogo de almacenes:', e.message)
      }
    }
  }

  // Carga ÚNICA del catálogo real de dietas del cliente, con bandera para
  // no resucitar dietas que luego se borren desde la app. También limpia los
  // 5 ejemplos que se sembraron en una versión previa.
  const dietsSeeded = await getAsync(`SELECT 1 AS x FROM app_meta WHERE meta_key='diets_seed_v1'`)
  if (isPruebas && !dietsSeeded) {
    await pool.request().query(`
      DELETE FROM diets WHERE name IN ('Normal','Blanda','Líquida','Blanda hiposódica','Diabética')
    `)
    const realDiets = [
      'Colaciones',
      'Dieta saludable',
      'Dieta normal',
      'Dieta hiposodica',
      'Dieta diabetica',
      'Dieta blanda',
      'Dieta sin colesistoquineticos',
      'Dieta sin grasa',
      'Dieta basa en plantas',
      'Dieta hepatopata',
      'Dieta nefropata sin terapia de sustitucion renal',
      'Dieta baja en purinas',
      'Dieta rica en fibra',
      'Dieta modificada en consistencia papilla',
      'Dieta liquidos completos',
      'Dieta de liquidos claros',
      'Nutricion Enteral',
    ]
    for (const name of realDiets) {
      await runAsync(
        `IF NOT EXISTS (SELECT 1 FROM diets WHERE name=?) INSERT INTO diets (name) VALUES (?)`,
        [name, name]
      )
    }
    await runAsync(`INSERT INTO app_meta (meta_key, meta_value) VALUES ('diets_seed_v1', ?)`,
      [new Date().toISOString()])
    console.log(`✅ Catálogo de dietas cargado (${realDiets.length})`)
  }

  // Seed métodos de cobro (employee_number habilitado por default)
  if (isPruebas) await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM client_scan_methods
                   WHERE client_id=(SELECT id FROM clients WHERE name='Demo Company B')
                     AND method='employee_number')
      INSERT INTO client_scan_methods (client_id, method, enabled)
      VALUES ((SELECT id FROM clients WHERE name='Demo Company B'), 'employee_number', 1);

    IF NOT EXISTS (SELECT 1 FROM client_scan_methods
                   WHERE client_id=(SELECT id FROM clients WHERE name='Demo Company C')
                     AND method='employee_number')
      INSERT INTO client_scan_methods (client_id, method, enabled)
      VALUES ((SELECT id FROM clients WHERE name='Demo Company C'), 'employee_number', 1);

    IF NOT EXISTS (SELECT 1 FROM client_scan_methods
                   WHERE client_id=(SELECT id FROM clients WHERE name='Demo Company A')
                     AND method='employee_number')
      INSERT INTO client_scan_methods (client_id, method, enabled)
      VALUES ((SELECT id FROM clients WHERE name='Demo Company A'), 'employee_number', 1);
  `);

  /* Semilla: que exista AL MENOS UN administrador.
     🚨 La condición es el ROL, no el username. Preguntando por
     `username='super_admin'`, esa cuenta genérica —con contraseña de variable
     de entorno— RESUCITABA en cada arranque aunque se hubiera creado una
     nominal y borrado la genérica. La invariante es "no quedarse sin admin".
     La contraseña inicial sale de SUPER_ADMIN_PASSWORD y solo se usa al CREAR;
     el bloque de bcrypt de abajo la hashea. */
  const adminExists = await getAsync(
    `SELECT 1 AS x FROM users WHERE role='super_admin' AND active=1`)
  if (!adminExists) {
    const adminPass = process.env.SUPER_ADMIN_PASSWORD
    if (!adminPass)
      throw new Error('Falta SUPER_ADMIN_PASSWORD: es obligatoria para crear el usuario administrador inicial en una base sin ninguno.')
    /* Puede existir un `super_admin` INACTIVO (desactivado en vez de borrado):
       reactivarlo es más seguro que chocar contra el UNIQUE de username. */
    await runAsync(
      `IF EXISTS (SELECT 1 FROM users WHERE username='super_admin')
         UPDATE users SET active=1, role='super_admin', password=?,
                          token_version=token_version+1
           WHERE username='super_admin';
       ELSE
         INSERT INTO users (username, password, role) VALUES ('super_admin', ?, 'super_admin');`,
      [adminPass, adminPass]
    )
    console.log('✅ No había ningún administrador activo: cuenta super_admin creada/reactivada (contraseña desde SUPER_ADMIN_PASSWORD)')
  }

  // Renombrar usuario legacy 'companya' → 'Admin_CompanyA' con rol admin_empresa
  if (isPruebas) await pool.request().query(`
    IF EXISTS (SELECT 1 FROM users WHERE username='companya')
      UPDATE users SET username='Admin_CompanyA', role='admin_empresa'
      WHERE username='companya';
  `);

  // Seed admins de empresa
  if (isPruebas) await pool.request().query(`
    IF NOT EXISTS (SELECT 1 FROM users WHERE username='Admin_CompanyA')
      INSERT INTO users (username, password, role, client_id)
      VALUES ('Admin_CompanyA', 'admin123', 'admin_empresa',
              (SELECT id FROM clients WHERE name='Demo Company A'));

    IF NOT EXISTS (SELECT 1 FROM users WHERE username='Admin_CompanyB')
      INSERT INTO users (username, password, role, client_id)
      VALUES ('Admin_CompanyB', 'admin123', 'admin_empresa',
              (SELECT id FROM clients WHERE name='Demo Company B'));

    IF NOT EXISTS (SELECT 1 FROM users WHERE username='Admin_CompanyC')
      INSERT INTO users (username, password, role, client_id)
      VALUES ('Admin_CompanyC', 'admin123', 'admin_empresa',
              (SELECT id FROM clients WHERE name='Demo Company C'));
  `);

  // Migración: hashear contraseñas que aún están en texto plano
  const plainUsers = await allAsync(
    `SELECT id, password FROM users WHERE password NOT LIKE '$2b$%'`, []
  );
  for (const u of plainUsers) {
    const hashed = await bcrypt.hash(u.password, 10);
    await runAsync('UPDATE users SET password=? WHERE id=?', [hashed, u.id]);
  }
  if (plainUsers.length > 0)
    console.log(`✅ ${plainUsers.length} contraseña(s) migradas a bcrypt`);
}

/* ──────────────────────────────────────────────
   Inicialización — llamar desde index.js antes de app.listen()
────────────────────────────────────────────── */
async function init() {
  const connStr = process.env.DB_CONNECTION_STRING;
  if (!connStr) throw new Error('La variable DB_CONNECTION_STRING no está definida');
  const config = parseConnectionString(connStr);
  pool = await sql.connect(config);
  console.log('✅ Conectado a Azure SQL Database');

  // Dueño del esquema: solo esta app (CafeteriaMS admin) corre las migraciones.
  // Cuando una segunda app (Pick & Go) comparta esta misma SQL, debe arrancar
  // con RUN_MIGRATIONS=false para NO tocar el esquema y evitar carreras.
  if (process.env.RUN_MIGRATIONS === 'false') {
    console.log('⏭️  RUN_MIGRATIONS=false — esta app NO ejecuta migraciones (consume el esquema existente)');
  } else {
    await createTables();
    console.log('✅ Tablas verificadas/creadas');
  }
}

module.exports = { init, runAsync, getAsync, allAsync, CLIENTS_TABLE };
