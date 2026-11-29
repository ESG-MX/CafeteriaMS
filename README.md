# CafeteriaMS

Sistema multiempresa para operar comedores industriales, cocinas de hospital y tiendas internas: cobro en kiosco, comandas de pacientes, punto de venta y los reportes de facturación de cada unidad.

## Qué incluye

- **Comedor**: cobro por número de empleado, huella (DigitalPersona 4500) o terminal externa con lector Hikvision; límites por empleado, horarios por servicio y grupos de consumo.
- **Operación sin conexión**: el kiosco cobra con la red caída (copia local + cola de cobros con idempotencia) y sincroniza al volver.
- **Hospital**: comandas por piso o por cama, censo de pacientes, dietas, vales con folio y firma, recepción de charolas con firma y etiquetas de cocina.
- **Retail**: punto de venta, productos, tickets, corte de caja y reporte de ventas.
- **Reportes Excel**: consumo, asistencia por día, placa mensual y documento de nómina, con la identidad visual de cada cliente.
- **Cuentas y seguridad**: roles `super_admin`, `super_consulta`, `admin_empresa`, `adc`, `scanner`, `cocina` y `comandas`; bitácora de auditoría, MFA con TOTP e inicio de sesión con Microsoft Entra ID.
- **Impresión térmica** silenciosa con QZ Tray y PWA con service worker.

| Capa | Tecnología |
|------|-----------|
| Frontend | React 19, Vite, Tailwind CSS |
| Backend | Node.js 22+, Express, WebSocket |
| Base de datos | SQL Server / Azure SQL |
| Pruebas | Vitest (~3,700 pruebas) |

## Arranque local

Requisitos: Node.js 22+ y una base SQL Server con TCP habilitado (Express o Developer sirven) o Azure SQL. LocalDB no funciona con el driver `mssql`.

```bash
npm install
npm --prefix client install
cp .env.example .env          # llena DB_CONNECTION_STRING, JWT_SECRET y SUPER_ADMIN_PASSWORD
npm run dev                   # API en :3001, cliente en :5173
```

La primera vez el servidor crea las tablas. Con `SEED_DEMO=true` además da de alta Demo Company A, B y C:

| Usuario | Contraseña | Rol |
|---------|-----------|-----|
| `super_admin` | la de `SUPER_ADMIN_PASSWORD` | Super Admin (todas las empresas) |
| `Admin_CompanyA`, `Admin_CompanyB`, `Admin_CompanyC` | `admin123` | Administrador de su empresa |

```bash
npm test                      # pruebas del servidor y de la lógica del cliente
```

## Impresión con QZ Tray

QZ firma cada trabajo de impresión. La firma se hace en el navegador para que el kiosco siga imprimiendo sin red, así que la llave va dentro del bundle; lo que **no** va es el repositorio:

1. `certs/digital-certificate.txt` es el certificado público (sí está en git).
2. Su llave privada va en `client/.env.local` como `VITE_QZ_PRIVATE_KEY` (ver `.env.example`). En CI, como secreto del build.
3. En cada terminal se corre `instalar-qz-tray.bat` **como administrador**: instala QZ Tray y registra el certificado como `override.crt`.

Sin la variable, la app imprime con el diálogo del navegador.
