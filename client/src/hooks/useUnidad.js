import { useEffect, useState, useCallback } from 'react'
import api from '../api'
import { pedirUnidad, MSG_CONFIG } from '../utils/unidad'

/* Configuración de la unidad, en un solo lugar.
   `unidad` arranca en null = TODAVÍA NO SE SABE: quien la use no debe dibujar
   la pantalla hasta tenerla, ni caer en un default. Si falla, `error` trae el
   mensaje y cada pantalla decide qué hacer con él (Reportes, por ejemplo, no
   avisa: muestra todos los formatos y deja elegir).
   La lógica pura vive en utils/unidad.js — aquí solo el estado de React. */
export default function useUnidad(clientId) {
  // Se guarda DE QUÉ unidad es lo cargado: al cambiar de empresa, lo anterior
  // deja de valer al instante, y una respuesta que llega tarde no pisa a la
  // nueva. Sin eso, la pantalla mostraba un momento la config de la anterior.
  const [estado, setEstado] = useState({ id: null, unidad: null, error: '' })

  const recargar = useCallback(() => {
    if (!clientId) return Promise.resolve(null)
    return pedirUnidad(clientId, async () => (await api.get(`/clients/${clientId}`)).data)
      .then(u => { setEstado({ id: clientId, unidad: u, error: '' }); return u })
      .catch(() => { setEstado({ id: clientId, unidad: null, error: MSG_CONFIG }); return null })
  }, [clientId])

  useEffect(() => { recargar() }, [recargar])

  const vigente = clientId && estado.id === clientId
  return {
    unidad: vigente ? estado.unidad : null,
    error:  vigente ? estado.error  : '',
    recargar,
  }
}
