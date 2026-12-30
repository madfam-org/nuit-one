// Load Nuit One's checked TypeScript player in Node without starting an HTTP listener.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

export async function loadGuitar() {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const vite = await createServer({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'error',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    ssr: { noExternal: true },
    optimizeDeps: { noDiscovery: true },
  });

  const load = (name) => vite.ssrLoadModule(`/src/lib/guitar/${name}.ts`);
  try {
    const [pack, instrument, solver, body, practice, render] = await Promise.all(
      [
        'twin',
        'acoustics/instrument',
        'acoustics/solver',
        'acoustics/body',
        'acoustics/practice',
        'acoustics/render',
      ].map(load),
    );
    const bytes = readFileSync(resolve(root, `static${pack.CLASSICAL_GUITAR_TWIN_URL}`));
    const twin = await instrument.readGuitar(new Uint8Array(bytes).buffer);
    return { twin, instrument, solver, body, practice, render };
  } finally {
    await vite.close();
  }
}
