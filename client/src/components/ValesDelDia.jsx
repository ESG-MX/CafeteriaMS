import { useState } from 'react'
import { agruparPacientes, agruparForaneos, foliosDelDia } from '../utils/vales'
import { alternarLlave } from '../utils/capturaPiso'

/* Panel «Vales del día»: para cuadrar contra los papeles al cerrar el turno.
   Una tarjeta por vale. PACIENTES: servicio → piso → dieta. FORÁNEOS: cuántos de cada servicio.
   Debajo, los folios del día (para anotarlos en el papel o buscar uno).
   Toda la agrupación vive en utils/vales.js (probada); aquí solo se pinta. */
const cuenta = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`

export default function ValesDelDia({ tipo, vales, cargando }) {
  // Se guarda lo CONTRAÍDO y no lo abierto: un piso que aparece por primera vez nace desplegado.
  const [cerrados, setCerrados] = useState(() => new Set())
  const g = tipo === 'foraneo' ? agruparForaneos(vales) : agruparPacientes(vales)
  const folios = foliosDelDia(vales)
  const [uno, varios] = ['dieta', 'dietas']

  return (
    <div className="bg-white rounded-xl shadow p-5 h-fit lg:h-full lg:min-h-0 flex flex-col">
      <div className="flex items-center justify-between mb-3 shrink-0">
        <h2 className="text-sm font-semibold text-gray-700">Vales del día</h2>
        <span className="text-sm font-bold text-navy-900 tabular-nums">
          {cuenta(folios.length, 'vale', 'vales')} · {cuenta(g.total, uno, varios)}
        </span>
      </div>

      {cargando && !vales?.length ? (
        <p className="text-center text-gray-400 text-sm py-8">Cargando…</p>
      ) : g.servicios.length === 0 ? (
        <p className="text-center text-gray-400 text-sm py-8">Sin vales registrados</p>
      ) : (
        /* UNA tarjeta por vale (folio + su total), para saber qué corresponde a cuál:
           · FORÁNEOS: cuántos de cada servicio y su nota.
           · PACIENTES: servicio → piso (se contrae) → dieta. */
        <div className="flex-1 min-h-0 flex flex-col">
        {/* Contraer deja solo el renglón de cada vale; desplegar abre vales y pisos */}
        {vales.length > 1 && (
          <div className="flex justify-end gap-4 mb-1.5 text-xs text-gray-500 shrink-0">
            <button type="button" onClick={() => setCerrados(new Set())} className="hover:underline">Desplegar todos</button>
            <button type="button" onClick={() => setCerrados(new Set(vales.map(v => `vale|${v.id}`)))} className="hover:underline">Contraer todos</button>
          </div>
        )}
        <div className="space-y-3 flex-1 min-h-0 lg:overflow-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          {vales.map(v => { const llaveVale = `vale|${v.id}`; const valeCerrado = cerrados.has(llaveVale); return (
            <div key={v.id} className="rounded-lg border border-blue-100 overflow-hidden">
              {/* El encabezado se contrae: con varios vales, cada uno ocupa solo su renglón */}
              <button type="button" aria-expanded={!valeCerrado}
                onClick={() => setCerrados(c => alternarLlave(c, llaveVale))}
                className="w-full flex items-center justify-between gap-2 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-left">
                <span className="flex items-center gap-2 min-w-0">
                  <span className="text-xs text-blue-700 w-3 shrink-0">{valeCerrado ? '▸' : '▾'}</span>
                  <span className="text-xs font-mono font-bold text-blue-900">{v.folio}</span>
                </span>
                <span className="text-xs font-semibold text-blue-900 tabular-nums">{cuenta(v.total, uno, varios)}</span>
              </button>
              {!valeCerrado && (<>

              {tipo === 'foraneo' ? (
                <div className="divide-y divide-gray-100">
                  {agruparForaneos([v]).servicios.map(s => (
                    <div key={s.meal} className="flex items-baseline justify-between gap-2 px-3 py-2 text-sm">
                      <span className="font-semibold text-gray-800">{s.label}</span>
                      <span className="text-gray-600 tabular-nums">{s.total}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="p-2 space-y-2">
                  {agruparPacientes([v]).servicios.map(s => (
                    <section key={s.meal}>
                      {/* px-[13px] = borde del piso (1) + px-3 de sus filas; el p-2 de la tarjeta ya cuenta para ambos: texto y total caen en la misma columna */}
                      <div className="flex items-baseline justify-between text-base font-bold text-blue-900 px-[13px]">
                        <span>{s.label}</span>
                        {/* Con un solo piso el total sería el mismo número que el del piso: se omite */}
                        {s.pisos.length > 1 && <span className="tabular-nums">{s.total}</span>}
                      </div>
                      <div className="mt-1.5 space-y-1.5">
                        {s.pisos.map(p => {
                          const llave = `${v.id}|${s.meal}|${p.piso}`
                          const cerrado = cerrados.has(llave)
                          return (
                            <div key={llave} className="rounded-lg border border-blue-100 overflow-hidden">
                              <button type="button" aria-expanded={!cerrado}
                                onClick={() => setCerrados(c => alternarLlave(c, llave))}
                                className="w-full flex items-center justify-between gap-2 px-3 py-1.5 bg-blue-50 text-left">
                                <span className="flex items-center gap-2 min-w-0">
                                  <span className="text-xs text-blue-700 w-3 shrink-0">{cerrado ? '▸' : '▾'}</span>
                                  <span className="text-sm font-semibold text-blue-900 truncate">{p.piso}</span>
                                </span>
                                <span className="text-sm font-semibold text-blue-900 tabular-nums">{p.total}</span>
                              </button>
                              {!cerrado && (
                                <div className="divide-y divide-gray-100">
                                  {p.dietas.map(d => (
                                    <div key={d.dieta} className="flex items-baseline justify-between gap-2 px-3 py-1.5 text-sm">
                                      <span className="font-semibold text-gray-800">{d.dieta}</span>
                                      <span className="text-gray-600 tabular-nums">{d.n}</span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              {v.nota && (
                <div className="px-3 py-2 border-t border-gray-100 bg-gray-50/60 text-sm text-gray-800 break-words">
                  <span className="text-[11px] font-semibold text-gray-400 uppercase mr-1.5">Nota</span>{v.nota}
                </div>
              )}
              </>)}
            </div>
          )})}
        </div>
        </div>
      )}

      {folios.length > 0 && (
        <div className="mt-4 pt-3 border-t border-gray-100 shrink-0">
          <h3 className="text-[11px] font-semibold text-gray-400 uppercase mb-1.5">Vales registrados</h3>
          <ul className="space-y-1 max-h-40 overflow-auto">
            {folios.map(f => (
              <li key={f.id} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-gray-700">{f.folio}</span>
                <span className="text-gray-400 truncate">{f.autoriza}</span>
                <span className="text-gray-600 tabular-nums whitespace-nowrap">{cuenta(f.total, uno, varios)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
