import { useState } from 'react'
import { M, modulosDe } from '../context/modulos'
import {
  INSIGNIAS, MODULOS_CON_CASILLA, alternarModulo, etiquetaDeTipo, iconosDe,
} from '../utils/tipoUnidad'

/* Tipo de unidad: una lista desplegable con CASILLAS para Comedor y Hospital
   —marcar las dos es la unidad dual— y Retail como opción ÚNICA, aparte.

   Solo personal del operador da de alta unidades, así que es ahí donde se decide
   si un cliente es solo comedor, solo hospital o las dos cosas.

   La lógica (qué texto se guarda al marcar o desmarcar) vive en
   utils/tipoUnidad.js y está probada; aquí solo se dibuja. */

const DESCRIPCION = {
  [M.COMEDOR]:  'Comedor (empleados)',
  [M.HOSPITAL]: 'Hospital (comandas)',
  [M.RETAIL]:   'Retail (tiendita)',
}

export default function SelectorTipoUnidad({ value, onChange }) {
  const [abierto, setAbierto] = useState(false)
  const tipo = value || M.COMEDOR
  const activos = modulosDe(tipo)
  const esRetail = activos.includes(M.RETAIL)

  const marcar = (modulo, activo) => onChange(alternarModulo(tipo, modulo, activo))

  return (
    <div className="relative">
      <button type="button" onClick={() => setAbierto(a => !a)}
        aria-haspopup="listbox" aria-expanded={abierto}
        className="w-full border rounded px-2 py-1 text-sm mt-0.5 bg-white flex items-center justify-between gap-2 text-left">
        <span className="truncate">{iconosDe(tipo)} {etiquetaDeTipo(tipo)}</span>
        <span className="text-gray-400 text-xs">▾</span>
      </button>

      {abierto && (
        <>
          {/* Cierra al hacer clic fuera */}
          <div className="fixed inset-0 z-10" onClick={() => setAbierto(false)}/>
          <div className="absolute z-20 mt-1 w-full bg-white border rounded-lg shadow-lg py-1">
            {MODULOS_CON_CASILLA.map(modulo => {
              const marcado = activos.includes(modulo)
              // El único módulo marcado no se puede quitar: una unidad sin módulos no existe.
              const unico = marcado && activos.length === 1
              return (
                <label key={modulo}
                  className={`flex items-center gap-2 px-3 py-1.5 text-sm ${unico ? 'text-gray-400' : 'cursor-pointer hover:bg-gray-50'}`}
                  title={unico ? 'La unidad necesita al menos un módulo' : undefined}>
                  <input type="checkbox" checked={marcado} disabled={unico}
                    onChange={e => marcar(modulo, e.target.checked)}/>
                  <span>{INSIGNIAS[modulo].icono} {DESCRIPCION[modulo]}</span>
                </label>
              )
            })}
            <div className="border-t my-1"/>
            <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-gray-50">
              <input type="radio" name="tipo-unidad-retail" checked={esRetail}
                onChange={() => marcar(M.RETAIL, true)}/>
              <span>{INSIGNIAS[M.RETAIL].icono} {DESCRIPCION[M.RETAIL]}</span>
            </label>
            <p className="px-3 pt-1 pb-1.5 text-[11px] text-gray-400">
              Marca Comedor y Hospital juntos para una unidad que lleva las dos operaciones.
              Retail va solo.
            </p>
          </div>
        </>
      )}
    </div>
  )
}
