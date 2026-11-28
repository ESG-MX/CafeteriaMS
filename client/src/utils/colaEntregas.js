/* ─────────────────────────────────────────────────────────────────────────
   Cola de entregas sin conexión.

   El wifi del hospital se cae: es una cocina, no una oficina. Si la firma no
   sube, se guarda y se reintenta.

   ⚠️ IndexedDB y no localStorage: la firma es una IMAGEN. Un par de firmas
   llenarían la cuota de localStorage (~5 MB) y a partir de ahí el guardado
   fallaría en silencio.
───────────────────────────────────────────────────────────────────────── */
const DB = 'cms_entregas'
const STORE = 'pendientes'

const abrir = () => new Promise((ok, err) => {
  const r = indexedDB.open(DB, 1)
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
  r.onsuccess = () => ok(r.result)
  r.onerror = () => err(r.error)
})

const conStore = async (modo, fn) => {
  const db = await abrir()
  return new Promise((ok, err) => {
    const tx = db.transaction(STORE, modo)
    const res = fn(tx.objectStore(STORE))
    tx.oncomplete = () => ok(res?.result ?? res)
    tx.onerror = () => err(tx.error)
  })
}

export const encolar = (entrega) =>
  conStore('readwrite', s => s.add({ ...entrega, encolada_en: new Date().toISOString() }))

export const pendientes = () => conStore('readonly', s => s.getAll())

export const quitar = (id) => conStore('readwrite', s => s.delete(id))

/**
 * Reintenta subir lo pendiente. `enviar` recibe la entrega y debe lanzar si no
 * se pudo. Devuelve { subidas, quedan }.
 *
 * 🚨 Un 4xx NO se reintenta para siempre: si el servidor la rechaza por regla
 * —el área ya tiene firma, por ejemplo— se saca de la cola. Si no, una entrega
 * inválida se quedaría atascada bloqueando el aviso de "pendientes".
 */
export async function sincronizar(enviar) {
  const cola = await pendientes()
  let subidas = 0
  for (const item of cola) {
    try {
      const { id, encolada_en, ...entrega } = item
      await enviar(entrega)
      await quitar(id)
      subidas++
    } catch (e) {
      const status = e?.response?.status
      if (status >= 400 && status < 500) { await quitar(item.id); continue }
      break                      // sin red: se conserva el orden y se reintenta luego
    }
  }
  return { subidas, quedan: (await pendientes()).length }
}
