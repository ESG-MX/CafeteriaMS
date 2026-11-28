import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

/* Sello del build. Lo manda la terminal al pedir su copia, para poder ver
   desde la central si un kiosco se quedó en una versión vieja — que si no es
   invisible y se corrige yendo máquina por máquina. */
const BUILD = new Date().toISOString().slice(0, 16).replace('T', ' ')

/* ───────────────────────────────────────────────────────────────────────────
   SERVICE WORKER — generado a mano, sin workbox.

   `vite-plugin-pwa` no logra escribir el worker con el toolchain de este
   proyecto (Vite 8 / rolldown): truena al generarlo. Y lo que hace falta cabe
   en 60 líneas, así que el worker vive en `sw-plantilla.js` y esto solo le
   inyecta la lista de archivos del build.

   ⚠️ Se listan los archivos de `dist/` YA construidos, así que entran también
   los de `public/` — los logos de los tickets y el SDK del lector de huella
   (`dp/*.js`), sin el cual el biométrico no arranca sin red.
─────────────────────────────────────────────────────────────────────────── */
function serviceWorker() {
  return {
    name: 'cms-service-worker',
    apply: 'build',
    closeBundle() {
      const dist = path.resolve('dist')
      const listar = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
        const ruta = path.join(dir, e.name)
        return e.isDirectory() ? listar(ruta) : [ruta]
      })
      const assets = listar(dist)
        .map(f => '/' + path.relative(dist, f).split(path.sep).join('/'))
        .filter(f => f !== '/sw.js' && f !== '/sw-kill.js')

      const sw = fs.readFileSync(path.resolve('sw-plantilla.js'), 'utf8')
        .replaceAll('__BUILD__', BUILD)
        .replaceAll('__ASSETS__', JSON.stringify(assets, null, 2))
      fs.writeFileSync(path.join(dist, 'sw.js'), sw)
      console.log(`  sw.js  ${assets.length} archivos precargados  ·  build ${BUILD}`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: { __BUILD__: JSON.stringify(BUILD) },
  plugins: [react(), serviceWorker()],
  server: {
    fs: {
      // `shared/permissions.json` vive en la raíz del repo, un nivel ARRIBA de
      // la raíz de Vite (client/). Sin esto, el servidor de desarrollo bloquea
      // la lectura por seguridad y el import truena solo en `npm run dev` — el
      // build sí lo resuelve. Es la única razón por la que existe este bloque.
      allow: ['..'],
    },
  },
})
