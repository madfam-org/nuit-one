// Local-only distribution. No routes or media served, no source recordings.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';

const [output] = process.argv.slice(2);
if (!output) throw new Error('Usage: node tools/guitar-studio.mjs /path/to/new-file.html');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const dir = 'static/twins/classical-guitar/classical-650/';
const audio = 'src/lib/guitar/acoustics/';
const twin = read(`${dir}classical-guitar.classical-650.twin.json`);
const binding = JSON.parse(read(`${audio}inputs.json`));
const proof = JSON.parse(read(`${dir}PROVENANCE.json`));
const model = readFileSync(resolve(root, dir, proof.model.file));
if (
  createHash('sha256').update(twin).digest('hex') !== binding.geometry.twin_sha256 ||
  createHash('sha256').update(model).digest('hex') !== binding.geometry.model_sha256 ||
  proof.twin.sha256 !== binding.geometry.twin_sha256 ||
  proof.model.sha256 !== binding.geometry.model_sha256 ||
  proof.source.commit !== binding.geometry.commit
)
  throw new Error('Rebuild the acoustic binding for this guitar first.');

const modules = new Set();
async function bundle(file, body) {
  const entry = resolve(root, file);
  const builds = await build({
    root,
    configFile: false,
    resolve: { alias: { $lib: resolve(root, 'src/lib') } },
    publicDir: false,
    logLevel: 'warn',
    plugins: body
      ? [
          svelte({ configFile: false, emitCss: false }),
          {
            name: 'portable-guitar',
            resolveId(id) {
              if (id === entry) return id;
            },
            load(id) {
              if (id === entry) return body;
            },
          },
        ]
      : [],
    build: { target: 'es2022', write: false, lib: { entry, formats: ['iife'], name: 'Guitar' } },
  });
  const [{ output: files }] = builds;
  if (files.length !== 1 || files[0].type !== 'chunk') throw new Error('Expected a standalone bundle.');
  const [chunk] = files;
  for (const [id, mod] of Object.entries(chunk.modules)) {
    if (mod.renderedLength > 0 && id.includes('/node_modules/')) modules.add(id);
  }
  return chunk.code;
}

const data = JSON.stringify({
  twin,
  model: model.toString('base64'),
  processor: await bundle(`${audio}processor.ts`),
  waveWorker: await bundle(`${audio}wave.worker.ts`),
}).replaceAll('<', '\\u003c');
const script = (
  await bundle(
    'guitar-local.js',
    `
  import {mount} from 'svelte';
  import GuitarStudio from './src/lib/components/guitar/GuitarStudio.svelte';
  import demo from './src/lib/data/guitar-demo-performance.json';
  import {readGuitar} from './src/lib/guitar/acoustics/instrument.ts';
  import {CLASSICAL_GUITAR_TWIN_URL as twinURL} from './src/lib/guitar/twin.ts';
  const main=document.querySelector('main');
  const payload=JSON.parse(document.getElementById('instrument').textContent);
  const moduleURL=code=>URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
  readGuitar(new TextEncoder().encode(payload.twin).buffer).then(twin=>{
    main.replaceChildren();
    // file: origins cannot import blob: modules in some audio worklets.
    const processor='data:text/javascript;charset=utf-8,'+encodeURIComponent(payload.processor);
    const renderURL=moduleURL(payload.waveWorker);
    const waveWorker=()=>new Worker(renderURL);
    const modelURL=twinURL.slice(0,twinURL.lastIndexOf('/')+1)+twin.model.file;
    const loader={async fetch(path){
      if(path===twinURL)return new Response(payload.twin);
      if(path===modelURL)return new Response(Uint8Array.from(atob(payload.model),b=>b.charCodeAt(0)));
      throw new Error('Missing local pack asset');
    }};
    mount(GuitarStudio,{target:main,props:{twin,demo,processor,waveWorker,loader}});
  }).catch(()=>{main.textContent='Could not verify the guitar. Open a fresh copy in a current browser.'});
`,
  )
).replaceAll('</script', '<\\/script');
const style = read('src/app.css')
  .split('/* Liquid Glass')[0]
  .replace('@import "tailwindcss";', '')
  .replace('@theme', ':root');
const hash = createHash('sha256').update(script).digest('base64');
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const licences = new Map();
for (const mod of modules) {
  let folder = dirname(mod);
  while (!existsSync(resolve(folder, 'package.json')) && basename(folder) !== 'node_modules' && folder !== '/')
    folder = dirname(folder);
  const name = JSON.parse(read(resolve(folder, 'package.json'))).name;
  if (!name || licences.has(name)) continue;
  const source = ['LICENSE', 'LICENSE.md', 'license', 'LICENSE.txt']
    .map((n) => resolve(folder, n))
    .find((n) => existsSync(n));
  if (!source) throw new Error(`Include the licence for ${name}`);
  licences.set(name, read(source));
}
const notices = [
  'Nuit One and its original études in A minor and E minor (Dos luces) · AGPL-3.0-only',
  read('../../LICENSE'),
  read(`${dir}NOTICE.md`),
  read('static/twins/CERN-OHL-W-2.0.txt'),
  read(`${dir}PROVENANCE.json`),
  binding.notice,
  ...[...licences].flat(),
].join('\n\n');

const page = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}' data:; style-src 'unsafe-inline'; worker-src blob:; img-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Classical guitar · Nuit One</title>
<style>
${style}
*{box-sizing:border-box}
body{max-width:1240px;margin:0 auto;padding:0 clamp(12px,3vw,32px) 36px}
header{height:60px;display:flex;align-items:center;gap:.5rem;margin-bottom:1.5rem;border-bottom:1px solid #ffffff1a;font-weight:700}
header svg{width:36px;height:36px;margin-left:-6px}
header small{margin-left:auto;font-size:.8125rem;font-weight:500;color:var(--color-text-secondary)}
footer{margin-top:1rem;padding-top:1rem;border-top:1px solid #ffffff1a;font-size:.8125rem;color:var(--color-text-secondary)}
footer summary{min-height:44px;cursor:pointer}
pre{font: .8125rem/1.6 var(--font-mono);white-space:pre-wrap;overflow-wrap:anywhere}
@media(max-width:560px){header{height:50px;margin-bottom:1rem}}
</style></head>
<body><header>${read('static/favicon.svg')}Nuit One<small>Offline practice</small></header>
<main>Loading the classical guitar…</main>
<footer><details><summary>Licences and instrument provenance</summary><pre id="pack-sources">${esc(notices)}</pre></details></footer>
<script type="application/json" id="instrument">${data}</script><script>${script}</script></body></html>`;
writeFileSync(output, page, { flag: 'wx' });
