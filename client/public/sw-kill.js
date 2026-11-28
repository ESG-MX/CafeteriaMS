/* PLAN DE REVERSA del service worker.

   🚨 Si sube un worker malo, NO se arregla desplegando: el worker viejo sigue
   sirviendo la app vieja desde su caché, así que el navegador del kiosco nunca
   ve el despliegue nuevo.

   CÓMO USARLO (en orden):
     1. En `client/vite.config.js`, quitar el bloque `VitePWA({...})` y su
        import. Eso hace que el build deje de generar `sw.js`.
     2. Copiar ESTE archivo sobre `client/public/sw.js` para que la ruta que
        los navegadores ya consultan devuelva un worker que se suicida.
     3. Desplegar. Cada terminal, en su siguiente carga, borra sus cachés,
        se desregistra y recarga limpia.
     4. Cuando todas hayan pasado, revertir el paso 2.

   ⚠️ Cada máquina necesita UNA carga con red para tomarlo. Una terminal
   apagada o sin señal sigue con la app vieja hasta que vuelva a conectarse.  */

self.addEventListener('install', () => self.skipWaiting())

self.addEventListener('activate', (evento) => {
  evento.waitUntil((async () => {
    for (const nombre of await caches.keys()) await caches.delete(nombre)
    await self.registration.unregister()
    for (const cliente of await self.clients.matchAll({ type: 'window' })) cliente.navigate(cliente.url)
  })())
})
