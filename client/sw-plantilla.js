/* ─────────────────────────────────────────────────────────────────────────
   SERVICE WORKER de CafeteriaMS — que la app ABRA sin red.

   ⚠️ Esta es la PLANTILLA. El build la copia a `dist/sw.js` sustituyendo el
   sello y la lista de archivos (ver el plugin en vite.config.js). No se edita
   el generado.

   Por qué a mano y no con workbox: `vite-plugin-pwa` no genera el worker con
   el toolchain de este proyecto (Vite 8 / rolldown) — truena al escribirlo.
   Y lo que hace falta cabe aquí: precargar el bundle y servirlo del caché.

   Lo que resuelve: la cola y la copia local cubren que el enlace se caiga a
   media mañana, pero no que el día EMPIECE sin señal — el HTML y el JS los
   sirve Azure y el navegador no tiene qué abrir. Detonante: Demo Company B, cuya
   ubicación a veces no tiene ni señal de celular.
───────────────────────────────────────────────────────────────────────── */
const CACHE = 'cms-__BUILD__'
const ASSETS = __ASSETS__

self.addEventListener('install', (e) => {
  /* 🚨 NO se llama skipWaiting() aquí. El worker nuevo se queda ESPERANDO
     hasta que la app diga que es buen momento (utils/actualizacion.js).
     Activarlo de inmediato recargaría la pantalla a media captura y tiraría
     el número que el cajero acaba de teclear. */
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)))
})

// La app pide el relevo cuando la caja está en reposo
self.addEventListener('message', (e) => {
  if (e.data?.type === 'ACTIVAR') self.skipWaiting()
})

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // Fuera los cachés de builds anteriores: si no, crecen sin tope
    for (const nombre of await caches.keys())
      if (nombre !== CACHE) await caches.delete(nombre)
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return

  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return

  /* ⛔ `/api` JAMÁS se cachea. La capa de datos ya tiene su almacén (la copia
     local y la cola); una respuesta de API guardada aquí sería una TERCERA
     fuente de verdad, y de las peores: invisible y sin fecha. */
  if (url.pathname.startsWith('/api')) return

  /* Navegación: red primero, caché de respaldo. Así un despliegue nuevo entra
     en cuanto hay enlace, y sin él la pantalla abre igual. */
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/index.html')))
    return
  }

  // Lo demás lleva hash en el nombre: es inmutable, el caché manda.
  e.respondWith(caches.match(req).then(r => r || fetch(req)))
})
