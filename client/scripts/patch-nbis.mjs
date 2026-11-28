/**
 * Genera client/src/vendor/nbis-js.patched.js a partir del paquete nbis-js.
 *
 * nbis-js solo expone checkDuplicateFingerFromBase64 (boolean) usando un umbral
 * bozorth fijo de 40, sin dar el puntaje crudo. Este parche agrega, en el mismo
 * scope del módulo (comparten la variable interna `bI` y el loader WASM `OA`):
 *   - matchScoreFromBase64(a, b)  → devuelve el puntaje bozorth real (number)
 *   - setBozorthThreshold(n)      → ajusta el umbral en tiempo de ejecución
 *   - getBozorthThreshold()       → lee el umbral actual
 *
 * Reejecuta este script si actualizas nbis-js:  node scripts/patch-nbis.mjs
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const __dirname = dirname(fileURLToPath(import.meta.url))
const SRC  = resolve(__dirname, '../node_modules/nbis-js/dist/nbis-js.js')
const DEST = resolve(__dirname, '../src/vendor/nbis-js.patched.js')

const original = readFileSync(SRC, 'utf8')

const EXPORT_BLOCK = `export {
  bI as BOZORTH_MATCH_THRESHOLD,
  pI as checkDuplicateFingerFromBase64,
  VI as getNfiqScoreFromBase64
};`

if (!original.includes(EXPORT_BLOCK)) {
  console.error('❌ No se encontró el bloque de exportación esperado — nbis-js cambió su estructura.')
  process.exit(1)
}

// Funciones inyectadas: replican el patrón ccall de pI pero devuelven el puntaje
const INJECTION = `async function __matchScore(v, l) {
  const D = Uint8Array.from(atob(v), (H) => H.charCodeAt(0)), Z = Uint8Array.from(atob(l), (H) => H.charCodeAt(0)), c = await OA();
  let q = c._malloc(4);
  const m = c.ccall("checkDuplicateFinger", "number", ["array", "number", "array", "number", "number"], [D, D.byteLength, Z, Z.byteLength, q]), T = c.getValue(q, "i32");
  if (c._free(q), m !== 0) throw new Error("Wasm Wrapper: error " + m);
  return T;
}
function __setThreshold(n) { bI = n; }
function __getThreshold() { return bI; }
export {
  bI as BOZORTH_MATCH_THRESHOLD,
  pI as checkDuplicateFingerFromBase64,
  VI as getNfiqScoreFromBase64,
  __matchScore as matchScoreFromBase64,
  __setThreshold as setBozorthThreshold,
  __getThreshold as getBozorthThreshold
};`

const header = `/* ARCHIVO GENERADO — no editar a mano. Fuente: nbis-js. Regenera con: node scripts/patch-nbis.mjs */\n`
const patched = header + original.replace(EXPORT_BLOCK, INJECTION)

writeFileSync(DEST, patched)
console.log(`✅ Generado ${DEST} (${patched.length} bytes)`)
