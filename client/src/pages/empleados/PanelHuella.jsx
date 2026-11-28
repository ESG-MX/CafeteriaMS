// Enrolamiento de huella para el cobro biométrico. Es específico de COMEDOR:
// un hospital no tiene plantilla que cobre. Ver la skill `biometrico`.
import { useState, useEffect, useRef } from 'react'
import api from '../../api'
import { getBiometricService, BIO_STATUS, QUALITY_HINTS, packTemplate, diagnoseSamples } from '../../utils/biometric'

const BIO_STEP_LABELS = {
  [BIO_STATUS.DISCONNECTED]: 'Servicio no conectado',
  [BIO_STATUS.CONNECTING]:   'Conectando al servicio...',
  [BIO_STATUS.NO_DEVICE]:    'Lector no detectado — conecta el DigitalPersona 4500',
  [BIO_STATUS.READY]:        'Listo — coloca el dedo en el lector',
  [BIO_STATUS.CAPTURING]:    'Leyendo huella...',
  [BIO_STATUS.ERROR]:        'Error del lector',
}

// Cuántas tomas del mismo dedo se piden al enrolar (más tomas = más confiable)
const ENROLL_SAMPLES = 3

export default function FingerprintEnrollPanel({ empId, hasTemplate, onEnrolled, onCleared }) {
  const [bioStatus, setBioStatus]   = useState(BIO_STATUS.DISCONNECTED)
  const [enrolling,  setEnrolling]  = useState(false)
  const [saving,     setSaving]     = useState(false)
  const [msg,        setMsg]        = useState('')
  const [hint,       setHint]       = useState('')   // guía de calidad en vivo
  const [progress,   setProgress]   = useState(0)    // tomas capturadas
  const [diag,       setDiag]       = useState(null) // diagnóstico de calibración
  const svcRef = useRef(null)

  useEffect(() => {
    // Misma sesión compartida que el Scanner (singleton): así enrolar y escanear
    // no compiten por el lector (DigitalPersona solo permite 1 conexión a la vez).
    const svc = getBiometricService()
    svcRef.current = svc
    const unsub  = svc.onStatusChange(setBioStatus)
    const unsubQ = svc.onQuality(code => {
      // Solo mostramos guía cuando la colocación es mala (code != 0)
      if (code !== 0) setHint(QUALITY_HINTS[code] ?? 'Reintenta la captura')
    })
    svc.connect().catch(() => {})
    return () => {
      unsub()
      unsubQ()
      // NO desconectar: la sesión se reutiliza. Solo cortamos la captura pendiente.
      svc.cancelCapture()
    }
  }, [])

  const startEnroll = async () => {
    const svc = svcRef.current
    if (!svc) return
    setEnrolling(true)
    setMsg('')
    setHint('')
    setProgress(0)
    setDiag(null)
    try {
      const samples = []
      for (let i = 0; i < ENROLL_SAMPLES; i++) {
        setMsg(`Toma ${i + 1} de ${ENROLL_SAMPLES} — coloca el dedo`)
        const wsq = await svc.capture(30_000)
        samples.push(wsq)
        setProgress(i + 1)
        setHint('')
        // Pausa breve para que levante y vuelva a colocar el dedo
        if (i < ENROLL_SAMPLES - 1) {
          setMsg(`✔ Toma ${i + 1} lista — levanta y vuelve a colocar el dedo`)
          await new Promise(r => setTimeout(r, 1200))
        }
      }
      setSaving(true)
      await api.put(`/employees/${empId}/biometric`, { biometric_template: packTemplate(samples) })
      setMsg('✅ Huella registrada correctamente')
      onEnrolled()
      // Diagnóstico de calibración — puntajes reales de este lector
      diagnoseSamples(samples).then(setDiag).catch(() => {})
    } catch (e) {
      setMsg(`❌ ${e.message}`)
    } finally {
      setEnrolling(false)
      setSaving(false)
      setHint('')
    }
  }

  const clearTemplate = async () => {
    if (!confirm('¿Eliminar la huella registrada de este empleado?')) return
    try {
      await api.delete(`/employees/${empId}/biometric`)
      setMsg('Huella eliminada')
      onCleared()
    } catch (e) { setMsg(`❌ ${e.message}`) }
  }

  const canCapture = bioStatus === BIO_STATUS.READY
  const isCapturing = bioStatus === BIO_STATUS.CAPTURING || enrolling

  return (
    <div className="border-t pt-4 mb-4">
      <h3 className="text-sm font-semibold mb-1">Huella Digital</h3>
      <p className="text-xs text-gray-400 mb-3">
        Requiere HID Authentication Device Client corriendo localmente
      </p>

      {/* Estado del lector */}
      <div className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs mb-3
        ${bioStatus === BIO_STATUS.READY     ? 'bg-green-50 text-green-700 border border-green-200'
        : bioStatus === BIO_STATUS.CAPTURING ? 'bg-blue-50 text-blue-700 border border-blue-200'
        : bioStatus === BIO_STATUS.NO_DEVICE ? 'bg-amber-50 text-amber-700 border border-amber-200'
        : 'bg-gray-50 text-gray-500 border border-gray-200'}`}>
        <span>{
          bioStatus === BIO_STATUS.READY     ? '🟢' :
          bioStatus === BIO_STATUS.CAPTURING ? '🔵' :
          bioStatus === BIO_STATUS.NO_DEVICE ? '🟡' : '⚪'
        }</span>
        <span>{BIO_STEP_LABELS[bioStatus] ?? bioStatus}</span>
      </div>

      {/* Estado actual de la plantilla */}
      <div className={`flex items-center justify-between px-3 py-2 rounded-lg border mb-3
        ${hasTemplate ? 'bg-green-50 border-green-200' : 'bg-gray-50 border-gray-200'}`}>
        <span className={`text-xs font-medium ${hasTemplate ? 'text-green-700' : 'text-gray-500'}`}>
          {hasTemplate ? '👆 Huella registrada' : 'Sin huella registrada'}
        </span>
        {hasTemplate && (
          <button onClick={clearTemplate}
            className="text-xs text-red-500 hover:text-red-700 underline ml-4">
            Eliminar
          </button>
        )}
      </div>

      {/* Progreso de tomas durante el enrolamiento */}
      {isCapturing && (
        <div className="flex items-center gap-1.5 mb-2">
          {Array.from({ length: ENROLL_SAMPLES }).map((_, i) => (
            <div key={i} className={`h-1.5 flex-1 rounded-full transition-colors
              ${i < progress ? 'bg-green-500' : 'bg-gray-200'}`} />
          ))}
        </div>
      )}

      {/* Botón de enrolamiento */}
      <button
        onClick={startEnroll}
        disabled={!canCapture || isCapturing || saving}
        className="w-full py-2.5 rounded-lg text-sm font-medium transition-colors
          bg-indigo-600 hover:bg-indigo-700 text-white
          disabled:opacity-40 disabled:cursor-not-allowed"
      >
        {saving      ? 'Guardando...' :
         isCapturing ? `🔵 Capturando (${progress}/${ENROLL_SAMPLES})...` :
         hasTemplate ? '🔄 Re-enrolar huella' :
                       `👆 Enrolar huella (${ENROLL_SAMPLES} tomas)`}
      </button>

      {/* Guía de calidad en vivo (mala colocación) */}
      {hint && (
        <p className="text-xs mt-2 text-amber-600 font-medium">⚠️ {hint}</p>
      )}

      {msg && (
        <p className={`text-xs mt-2 ${msg.startsWith('✅') ? 'text-green-600' : msg.startsWith('❌') ? 'text-red-600' : 'text-gray-500'}`}>
          {msg}
        </p>
      )}

      {/* Diagnóstico de calibración — sirve para ajustar el umbral de lectura */}
      {diag && (
        <div className="mt-2 text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-gray-600">
          <div className="font-medium text-gray-500 mb-0.5">🔧 Diagnóstico (puntajes del lector)</div>
          <div>Mismo dedo (auto): <span className="font-mono">{diag.self ?? '—'}</span></div>
          <div>Entre tomas: <span className="font-mono">{diag.cross.map(s => s ?? '✗').join(' · ') || '—'}</span></div>
          <div className="text-gray-400 mt-0.5">Umbral actual: {diag.threshold} — las "entre tomas" deben quedar por encima para reconocer la huella.</div>
        </div>
      )}
    </div>
  )
}

// ── Modal de empleado ─────────────────────────────────────────────
