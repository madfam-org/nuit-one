// Package only the demo's local listening component. This command does not write to static/.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { build } from 'vite';

const [bankPath, output] = process.argv.slice(2);
if (!bankPath || !output) throw new Error('Usage: node tools/sound-preview.mjs bank.json preview.html');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const folder = resolve(root, 'static/twins/fretted-neck-assembly/classical-650');
const proof = JSON.parse(readFileSync(resolve(folder, 'PROVENANCE.json'), 'utf8'));
const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
const twinFile = readFileSync(resolve(folder, 'fretted-neck-assembly.classical-650.twin.json'));
const twin = JSON.parse(twinFile);
if (
  bank.contract !== 'instrument.sound.v1' ||
  bank.geometry?.twin_sha256 !== createHash('sha256').update(twinFile).digest('hex') ||
  bank.geometry.twin_sha256 !== proof.twin.sha256 ||
  bank.geometry.model_sha256 !== proof.model.sha256 ||
  bank.geometry.commit !== proof.source.commit
)
  throw new Error('Choose a verified bank for the committed guitar twin.');

const entry = resolve(root, 'sound-preview-entry.js');
const result = await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  plugins: [
    svelte({ configFile: false, emitCss: false }),
    {
      name: 'local-sound-preview',
      resolveId(id) {
        if (id === entry) return id;
      },
      load(id) {
        if (id === entry)
          return `
          import { mount } from 'svelte';
          import SoundPreview from './src/lib/components/guitar/SoundPreview.svelte';
          const initial = JSON.parse(document.getElementById('bank').textContent);
          try {
            mount(SoundPreview, {target: document.querySelector('main'), props: {initial}});
          } catch {
            document.querySelector('main').textContent = 'Could not load this sound bank. Verify it against the guitar twin.';
          }`;
      },
    },
  ],
  build: {
    write: false,
    target: 'es2022',
    lib: { entry, formats: ['iife'], name: 'Audition' },
  },
});
const script = result[0].output.find((item) => item.type === 'chunk').code;
const input = JSON.stringify({ bank, twin, proof }).replaceAll('<', '\\u003c');
const icon = readFileSync(resolve(root, 'static/favicon.svg'), 'utf8');
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Classical guitar · Nuit One</title>
<style>
html{color-scheme:dark;background:#0a0a0f;color:#f0f0f5;font:16px Inter,system-ui,sans-serif}
body{margin:0 auto;padding:0 clamp(16px,4vw,56px) 20px;max-width:1176px}
header.brand{display:flex;align-items:center;font-weight:700;letter-spacing:-.02em;border-bottom:1px solid #ffffff24;
margin-bottom:clamp(20px,4vh,44px);height:68px;gap:8px}
.brand svg{width:36px;height:36px;margin-left:-6px}
.brand small{font-weight:500;color:#a0a0b0;letter-spacing:0;margin-left:auto}
::selection{background:#00f5ff;color:#0a0a0f}
</style></head><body><header class="brand">${icon}Nuit One<small>Guitar sound preview</small></header>
<main></main><script type="application/json" id="bank">${input}</script>
<script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`;
writeFileSync(output, html, { flag: 'wx' });
