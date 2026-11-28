/* ─────────────────────────────────────────────────────────────────────────
   ALMACÉN LOCAL (IndexedDB) — solo la plomería.

   Se saca aparte para que las colas puedan probarse: la POLÍTICA (qué se
   reintenta, qué se descarta, en qué orden) vive en el módulo de la cola y
   recibe el almacén por parámetro, así que en las pruebas se le pasa uno de
   memoria. `vitest.config.js` corre en `node` y aquí no hay IndexedDB.

   ⚠️ `colaEntregas.js` tiene esta misma plomería copiada. No se migró porque
   está en producción y no tiene pruebas: el día que se toque, que use esto.
───────────────────────────────────────────────────────────────────────── */

export function almacenIndexedDB(nombreDB, nombreStore) {
  const abrir = () => new Promise((ok, err) => {
    const r = indexedDB.open(nombreDB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(nombreStore, { keyPath: 'id', autoIncrement: true })
    r.onsuccess = () => ok(r.result)
    r.onerror = () => err(r.error)
  })

  const con = async (modo, fn) => {
    const db = await abrir()
    return new Promise((ok, err) => {
      const tx = db.transaction(nombreStore, modo)
      const res = fn(tx.objectStore(nombreStore))
      tx.oncomplete = () => ok(res?.result ?? res)
      tx.onerror = () => err(tx.error)
    })
  }

  return {
    listar:  ()          => con('readonly',  s => s.getAll()),
    agregar: (item)      => con('readwrite', s => s.add(item)),
    quitar:  (id)        => con('readwrite', s => s.delete(id)),
    /* Lee-modifica-escribe dentro de la MISMA transacción: con dos separadas,
       un cobro que entra en medio se perdería. */
    marcar:  (id, campos) => con('readwrite', s => {
      const p = s.get(id)
      p.onsuccess = () => { if (p.result) s.put({ ...p.result, ...campos }) }
    }),
  }
}

/* ── ALMACENAMIENTO PERSISTENTE ──────────────────────────────────────────
   🚨 Un navegador puede BORRAR SOLO los datos de un sitio cuando el disco se
   llena, salvo que el sitio haya pedido persistencia. En un kiosco —equipo de
   años, disco chico— eso se llevaría la cola, que es lo único que existe SOLO
   ahí: cada renglón es una comida ya servida.

   Chrome se la concede sin preguntar a un sitio de uso frecuente o instalado.
   No hay diálogo que el cajero tenga que aceptar.

   Recibe el gestor por parámetro para poder probarlo: `navigator` no existe en
   el entorno `node` de las pruebas. */
export async function pedirPersistencia(gestor) {
  const s = gestor ?? (typeof navigator !== 'undefined' ? navigator.storage : null)
  if (!s?.persist) return null            // navegador sin soporte: no se sabe
  try {
    if (await s.persisted?.()) return true
    return await s.persist()
  } catch { return null }
}

/* Almacén de memoria. Existe para las pruebas, pero también es el respaldo
   cuando IndexedDB no está disponible: sin él, un navegador con el
   almacenamiento bloqueado tiraría la pantalla en vez de operar peor. */
export function almacenMemoria(inicial = []) {
  let filas = inicial.map((f, i) => ({ id: i + 1, ...f }))
  let siguiente = filas.length + 1
  return {
    listar:  async () => filas.map(f => ({ ...f })),
    agregar: async (item) => { const id = siguiente++; filas.push({ id, ...item }); return id },
    quitar:  async (id) => { filas = filas.filter(f => f.id !== id) },
    marcar:  async (id, campos) => {
      filas = filas.map(f => (f.id === id ? { ...f, ...campos } : f))
    },
  }
}
