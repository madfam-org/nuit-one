/** Browser-only entry, dynamically imported behind Nuit One's twin-stage switch. */
import GuitarStudio from '../../components/guitar/GuitarStudio.svelte';
import { CLASSICAL_GUITAR_TWIN_URL } from '../twin.js';
import { readGuitar } from './instrument.js';
import processor from './processor.ts?worker&url';
import WaveWorker from './wave.worker.ts?worker&inline';

export async function loadStudio(signal: AbortSignal) {
  const response = await fetch(CLASSICAL_GUITAR_TWIN_URL, { signal, mode: 'same-origin', redirect: 'error' });
  if (!response.ok) throw new Error('The guitar could not be loaded.');
  const twin = await readGuitar(await response.arrayBuffer());
  // A bundled worker inherits the application's COEP on adapter-node, where
  // static worker responses otherwise bypass the page's header hook.
  return { GuitarStudio, twin, processor, waveWorker: () => new WaveWorker() };
}
