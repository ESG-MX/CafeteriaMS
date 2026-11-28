// Qué se trae de SDC, qué es propio de CafeteriaMS y los ajustes que no son solo renombrar.
// Las rutas de CONSERVAR, PARCHES y PARCHES_BINARIOS son las de CafeteriaMS (ya renombradas).
const fs = require('fs');
const path = require('path');

const EXCLUIR = [
  /\.md$/,
  'docs/',
  'server/lib/punteros.test.js',
  '.claude/',
  '.github/',
  'certs/',
  'instalar-qz-tray.bat',
  /^[^/]*(seed|prueba|diag|copiar)[^/]*\.js$/,
  'client/public/SDC_Logo_Gb.png',
];

const CONSERVAR = [
  'README.md',
  '.env.example',
  '.github/',
  'certs/',
  'instalar-qz-tray.bat',
  'scripts/sincronizar-sdc/',
  'client/tailwind.config.js',
  'client/public/favicon.svg',
  'client/public/logo-horizontal.png',
  'client/public/logo-icon.png',
  'client/public/logo-thermal.png',
  'client/public/login_right.png',
  'client/public/logos/demo-c.png',
  'server/data/whs_clients.json',
];

const CRUDOS = [
  'client/src/vendor/',
  'client/public/dp/',
];

const IGNORAR_EN_GIT = [
  '*.key',
  'certs/*key*.pem',
  'scripts/sincronizar-sdc/reglas.local.js',
];

function exigir(texto, patron, reemplazo, que) {
  if (!patron.test(texto)) throw new Error(`Parche sin efecto: ${que}. SDC cambió ese código; revisa scripts/sincronizar-sdc/parches.js.`);
  return texto.replace(patron, () => reemplazo);
}

const PARCHES = {
  // La llave de QZ sale de una variable de build; el certificado es el de certs/.
  'client/src/utils/printer.js': (t, { leer }) => {
    const cert = leer('certs/digital-certificate.txt').toString('utf8').trim().replace(/\r/g, '');
    t = exigir(t, /const CERT = `-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----`/,
      `const CERT = \`${cert}\``, 'certificado de QZ en printer.js');
    t = exigir(t, /const PRIVATE_KEY_PEM = `-----BEGIN PRIVATE KEY-----[\s\S]*?-----END PRIVATE KEY-----`/,
      "const PRIVATE_KEY_PEM = (import.meta.env.VITE_QZ_PRIVATE_KEY || '').replace(/\\\\n/g, '\\n')",
      'llave de QZ en printer.js');
    const eol = t.includes('\r\n') ? '\r\n' : '\n';
    t = exigir(t, /if \(_cryptoKey\) return _cryptoKey\r?\n/,
      `if (_cryptoKey) return _cryptoKey${eol}  if (!PRIVATE_KEY_PEM) throw new Error('VITE_QZ_PRIVATE_KEY no configurada')${eol}`,
      'aviso de llave faltante en printer.js');
    return t.replace(/\r?\n/g, eol);
  },

  'client/src/utils/logoTermico.js': (t, { leer }) => exigir(t,
    /'data:image\/png;base64,[A-Za-z0-9+/=]+'/,
    `'data:image/png;base64,${leer('client/public/logo-thermal.png').toString('base64')}'`,
    'logo térmico embebido'),

  'package.json': t => {
    const pkg = JSON.parse(t);
    pkg.name = 'cafeteria-ms';
    pkg.scripts = { ...pkg.scripts, 'sincronizar-sdc': 'node scripts/sincronizar-sdc' };
    return JSON.stringify(pkg, null, 2) + '\n';
  },
};

const PARCHES_BINARIOS = {
  // Plantilla Excel: textos por las reglas y el membrete por uno neutral del mismo tamaño.
  'server/templates/placa-mensual.xlsx': async (buf, { aqui, aplicar }) => {
    const JSZip = require('jszip');
    const zip = await JSZip.loadAsync(buf, { createFolders: false });
    const membrete = fs.readFileSync(path.join(aqui, 'activos', 'placa-membrete.jpg'));
    for (const nombre of Object.keys(zip.files)) {
      const f = zip.files[nombre];
      if (f.dir) continue;
      if (/\.(xml|rels)$/.test(nombre)) zip.file(nombre, aplicar(await f.async('string')), { date: f.date, createFolders: false });
      else if (/^xl\/media\//.test(nombre)) {
        if (!/\.jpe?g$/i.test(nombre)) throw new Error(`placa-mensual.xlsx trae una imagen que no es JPG: ${nombre}`);
        zip.file(nombre, membrete, { date: f.date, createFolders: false });
      }
    }
    return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  },
};

module.exports = { EXCLUIR, CONSERVAR, CRUDOS, IGNORAR_EN_GIT, PARCHES, PARCHES_BINARIOS };
