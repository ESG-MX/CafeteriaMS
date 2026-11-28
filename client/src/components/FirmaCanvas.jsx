import { useRef, useEffect, useState } from 'react'

/* Firma en pantalla. Sin librería: son eventos de puntero sobre un canvas.
   `pointer*` y no `touch*`/`mouse*`: la misma implementación sirve en tableta
   y con ratón, que es como se va a usar (el repartidor pasa el dispositivo). */
export default function FirmaCanvas({ onChange, alto = 150, etiqueta = 'Firma de quien recibe *' }) {
  const ref = useRef(null)
  const dibujando = useRef(false)
  const [vacio, setVacio] = useState(true)

  useEffect(() => {
    const c = ref.current
    const dimensionar = () => {
      // Se dimensiona por devicePixelRatio: sin esto el trazo sale borroso en
      // pantallas densas, que son justo las de las tabletas.
      const dpr = window.devicePixelRatio || 1
      const ancho = c.parentElement.clientWidth
      if (!ancho) return
      c.width = ancho * dpr
      c.height = alto * dpr
      c.style.width = `${ancho}px`
      c.style.height = `${alto}px`
      const ctx = c.getContext('2d')
      ctx.scale(dpr, dpr)
      ctx.lineWidth = 2
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.strokeStyle = '#0F172A'
    }
    dimensionar()

    /* Al rotar el dispositivo hay que rehacer el lienzo, pero eso lo BORRA.
       Solo se redimensiona si está vacío: destruir una firma a medias por
       girar la tableta sería peor que dejarla al ancho anterior. */
    const alRedimensionar = () => { if (vacio) dimensionar() }
    const ro = new ResizeObserver(alRedimensionar)
    ro.observe(c.parentElement)
    return () => ro.disconnect()
  }, [alto, vacio])

  const punto = (e) => {
    const r = ref.current.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  const inicio = (e) => {
    e.preventDefault()
    dibujando.current = true
    ref.current.setPointerCapture(e.pointerId)
    const ctx = ref.current.getContext('2d')
    const p = punto(e)
    ctx.beginPath()
    ctx.moveTo(p.x, p.y)
  }

  const mover = (e) => {
    if (!dibujando.current) return
    const ctx = ref.current.getContext('2d')
    const p = punto(e)
    ctx.lineTo(p.x, p.y)
    ctx.stroke()
    if (vacio) setVacio(false)
  }

  const fin = () => {
    if (!dibujando.current) return
    dibujando.current = false
    onChange?.(ref.current.toDataURL('image/png'))
  }

  const limpiar = () => {
    const c = ref.current
    c.getContext('2d').clearRect(0, 0, c.width, c.height)
    setVacio(true)
    onChange?.('')
  }

  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <label className="text-xs text-gray-600">{etiqueta}</label>
        {!vacio && (
          <button type="button" onClick={limpiar}
            className="text-[11px] text-gray-400 hover:text-danger">Limpiar</button>
        )}
      </div>
      <div className="border-2 border-dashed border-gray-300 rounded-lg bg-white relative">
        <canvas ref={ref}
          onPointerDown={inicio} onPointerMove={mover}
          onPointerUp={fin} onPointerLeave={fin}
          className="touch-none block cursor-crosshair"/>
        {vacio && (
          <span className="absolute inset-0 flex items-center justify-center text-gray-300 text-sm pointer-events-none">
            Firme aquí
          </span>
        )}
      </div>
    </div>
  )
}
