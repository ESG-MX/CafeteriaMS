const path = require('path')

/* ──────────────────────────────────────────────
   Qué archivos aceptan las CARGAS MASIVAS (empleados, servicios de empleados, censo).

   Solo `.xlsx`. La pantalla decía «.xlsx / .csv» y el selector de archivos ofrecía
   también `.xls`, pero `lib/excel.js` abre todo con `exceljs.xlsx.load`, que solo lee un
   `.xlsx` (internamente un zip): un CSV o un `.xls` viejo fallaba al leerlo, y antes de
   este filtro la gente se enteraba con un error técnico DESPUÉS de subir el archivo.
   Se dice la verdad en los tres lugares —el texto, el selector y este filtro— en vez de
   aparentar un formato que no se lee.

   ⏳ Si algún día se quiere CSV hay que resolver, antes que nada, la CODIFICACIÓN (el CSV
   que guarda Excel en español suele ser Windows-1252, no UTF-8) y el SEPARADOR (coma o
   punto y coma). Ver docs/BACKLOG.md.
────────────────────────────────────────────── */
const EXTENSIONES_CARGA = ['.xlsx']

const MENSAJE_SOLO_XLSX =
  'Solo se permiten archivos Excel (.xlsx). Si tu archivo es .csv o .xls, ábrelo en Excel y guárdalo como «Libro de Excel (.xlsx)».'

// `fileFilter` de multer. Un archivo que no es .xlsx se rechaza con un 400 que lo explica
// (patients.js lo descartaba en silencio y la persona veía «Archivo requerido»).
function soloXlsx(req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase()
  if (EXTENSIONES_CARGA.includes(ext)) return cb(null, true)
  cb(Object.assign(new Error(MENSAJE_SOLO_XLSX), { status: 400 }))
}

module.exports = { soloXlsx, EXTENSIONES_CARGA, MENSAJE_SOLO_XLSX }
