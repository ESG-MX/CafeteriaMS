import { defineConfig } from 'vitest/config'

// Pruebas del servidor (CommonJS, services/) y de la lógica pura del cliente
// (client/src/context/permissions.js). Entorno node: ninguna prueba monta React
// ni el DOM — a propósito, para que corran en segundos.
export default defineConfig({
  test: {
    environment: 'node',
    /* 🚨 Zona horaria FIJA. Sin esto, una prueba de fecha pasa en la máquina de
       quien la escribió (México, UTC-6) y falla en el CI, que corre en UTC — el
       mismo error que este sistema persigue en producción, cometido dentro de
       las pruebas. Se fija la de las unidades: es la que el sistema responde. */
    env: { TZ: 'America/Mexico_City' },
    include: [
      'server/**/*.test.js',
      'client/src/**/*.test.js',
      // El puente del lector vive fuera del build del cliente y del deploy,
      // pero sus pruebas corren aquí: sin esta línea nacerían muertas.
      'puente-lector/**/*.test.js',
      // El permiso del navegador para la huella: un .bat, fuera del build.
      'lector-huella/**/*.test.js',
    ],
    // El build de Vite y node_modules quedan fuera
    exclude: ['**/node_modules/**', 'client/dist/**'],
    // Nota: el servidor es CommonJS y `vi.mock` NO intercepta los require()
    // internos de un módulo CJS. Las pruebas de server/ usan createRequire +
    // vi.spyOn sobre el módulo real (caché de Node compartido con el servicio).
    // Ver la explicación en server/services/comandas.service.test.js.
  },
})
