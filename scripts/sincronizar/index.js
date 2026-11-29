#!/usr/bin/env node
// Trae el código del repositorio base a CafeteriaMS: copia, renombra, parcha y verifica que no quede nada prohibido.
// Uso: npm run sincronizar -- <ruta-al-repo-base> [commit] [--forzar]
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const AQUI = __dirname;
const RAIZ = path.resolve(AQUI, '..', '..');
const RUTA_REGLAS = path.join(AQUI, 'reglas.local.js');
const ESTADO = path.join(AQUI, 'ultima-sincronizacion.json');

const git = (cwd, args, encoding) => execFileSync('git', ['-C', cwd, ...args], { maxBuffer: 1 << 30, encoding });
const coincide = (ruta, patrones) => patrones.some(p =>
  p instanceof RegExp ? p.test(ruta) : p.endsWith('/') ? ruta.startsWith(p) : ruta === p);

function aplicador(reemplazos) {
  return texto => reemplazos.reduce((t, [de, a]) =>
    typeof de === 'string' ? t.split(de).join(a) : t.replace(de, a), texto);
}

function esBinario(buf) {
  return buf.subarray(0, 8000).includes(0);
}

function buscarProhibidos(ruta, texto, prohibidos) {
  const hallazgos = [];
  texto.split('\n').forEach((linea, i) => {
    for (const re of prohibidos) if (re.test(linea)) {
      hallazgos.push(`${ruta}:${i + 1}  [${re.source}]  ${linea.trim().slice(0, 140)}`);
      break;
    }
  });
  return hallazgos;
}

async function main() {
  const args = process.argv.slice(2);
  const forzar = args.includes('--forzar');
  const [rutaBase, rev = 'HEAD'] = args.filter(a => !a.startsWith('--'));
  if (!rutaBase) throw new Error('Uso: npm run sincronizar -- <ruta-al-repo-base> [commit] [--forzar]');
  if (!fs.existsSync(RUTA_REGLAS))
    throw new Error(`Falta ${path.relative(RAIZ, RUTA_REGLAS)} (no va en git). Créalo a partir de reglas.ejemplo.js.`);

  const { REEMPLAZOS, PROHIBIDOS, EXCLUIR: EXCLUIR_LOCAL = [] } = require(RUTA_REGLAS);
  const { EXCLUIR: EXCLUIR_BASE, CONSERVAR, CRUDOS, PARCHES, PARCHES_BINARIOS, IGNORAR_EN_GIT } = require('./parches');
  const EXCLUIR = [...EXCLUIR_BASE, ...EXCLUIR_LOCAL];
  const aplicar = aplicador(REEMPLAZOS);

  const sucio = git(RAIZ, ['status', '--porcelain', '--untracked-files=no'], 'utf8').trim();
  if (sucio && !forzar)
    throw new Error('CafeteriaMS tiene cambios sin commit. Haz commit primero, o usa --forzar si sabes que se pueden sobrescribir.');

  const commit = git(rutaBase, ['rev-parse', rev], 'utf8').trim();
  const archivos = git(rutaBase, ['ls-tree', '-r', '--name-only', commit], 'utf8').split('\n').filter(Boolean);
  const ctx = { raiz: RAIZ, aqui: AQUI, aplicar, leer: r => fs.readFileSync(path.join(RAIZ, r)) };

  const salida = new Map();
  const revisar = new Set();
  const parchesUsados = new Set();
  for (const origen of archivos) {
    if (coincide(origen, EXCLUIR)) continue;
    const destino = aplicar(origen);
    if (coincide(destino, CONSERVAR)) continue;
    let contenido = git(rutaBase, ['cat-file', '--filters', `${commit}:${origen}`]);

    if (PARCHES_BINARIOS[destino]) {
      contenido = await PARCHES_BINARIOS[destino](contenido, ctx);
      parchesUsados.add(destino);
    } else if (!coincide(origen, CRUDOS) && !esBinario(contenido)) {
      let texto = aplicar(contenido.toString('utf8'));
      if (PARCHES[destino]) { texto = PARCHES[destino](texto, ctx); parchesUsados.add(destino); }
      contenido = Buffer.from(texto, 'utf8');
      revisar.add(destino);
    }
    salida.set(destino, contenido);
  }

  const sinUsar = [...Object.keys(PARCHES), ...Object.keys(PARCHES_BINARIOS)].filter(p => !parchesUsados.has(p));
  if (sinUsar.length) throw new Error(`Parches sin archivo en el repo base (¿se movió?): ${sinUsar.join(', ')}`);

  const gi = salida.get('.gitignore')?.toString('utf8') ?? '';
  const faltan = IGNORAR_EN_GIT.filter(l => !gi.split(/\r?\n/).includes(l));
  if (faltan.length) salida.set('.gitignore', Buffer.from(`${gi.replace(/\s*$/, '\n')}\n# CafeteriaMS\n${faltan.join('\n')}\n`));

  const previos = fs.existsSync(ESTADO) ? JSON.parse(fs.readFileSync(ESTADO, 'utf8')).archivos || [] : [];
  const candidatos = new Set([...git(RAIZ, ['ls-files'], 'utf8').split('\n').filter(Boolean), ...previos]);
  const borrados = [...candidatos].filter(r => !salida.has(r) && !coincide(r, CONSERVAR) && fs.existsSync(path.join(RAIZ, r)));
  for (const r of borrados) fs.rmSync(path.join(RAIZ, r), { force: true });

  let nuevos = 0, cambiados = 0;
  const tocados = [];
  for (const [r, buf] of salida) {
    const abs = path.join(RAIZ, r);
    const antes = fs.existsSync(abs) ? fs.readFileSync(abs) : null;
    if (antes && antes.equals(buf)) continue;
    antes ? cambiados++ : nuevos++;
    tocados.push(`${antes ? 'M' : 'A'} ${r}`);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, buf);
  }

  const hallazgos = [...revisar].flatMap(r => buscarProhibidos(r, salida.get(r).toString('utf8'), PROHIBIDOS));
  fs.writeFileSync(ESTADO, JSON.stringify({ commit, fecha: new Date().toISOString(), archivos: [...salida.keys()].sort() }, null, 2) + '\n');

  console.log(`Base ${commit.slice(0, 7)} → ${salida.size} archivos (${nuevos} nuevos, ${cambiados} cambiados, ${borrados.length} borrados)`);
  if (tocados.length + borrados.length <= 40) [...tocados, ...borrados.map(r => `D ${r}`)].forEach(l => console.log('  ' + l));
  if (hallazgos.length) {
    console.error(`\n${hallazgos.length} línea(s) con texto prohibido. Agrega reglas en reglas.local.js y vuelve a correr:\n`);
    hallazgos.slice(0, 200).forEach(h => console.error('  ' + h));
    process.exitCode = 1;
  } else {
    console.log('Sin texto prohibido.');
  }
}

main().catch(e => { console.error(e.message); process.exitCode = 2; });
