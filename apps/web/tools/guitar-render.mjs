// Local score in, synthesized PCM out. No server, microphone, reference track or sound API.
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { loadGuitar } from './guitar-kernel.mjs';

const [source, output, rateText = '48000', ...extra] = process.argv.slice(2);
const rate = Number(rateText);
if (!source || !output?.toLowerCase().endsWith('.wav') || extra.length || ![44100, 48000, 96000].includes(rate))
  throw new Error('Usage: node tools/guitar-render.mjs score.json new-file.wav [44100|48000|96000]');
if (existsSync(output)) throw new Error('Choose a new WAV file name.');
const stat = statSync(source);
if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error('Expected a local score no larger than 1 MiB.');
const { twin, instrument, practice, render } = await loadGuitar();
const { gestures } = await practice.openPiece(new File([readFileSync(source)], basename(source)), twin);
const { hits, taps, setup } = gestures;
const audio = render.renderTake(instrument.buildInstrument(twin, setup), hits, taps, rate);
writeFileSync(output, new Uint8Array(render.waveFile(audio)), { flag: 'wx' });
console.log(
  JSON.stringify({
    notes: hits.length,
    taps: taps.length,
    frames: audio.left.length,
    rate,
    channels: 2,
    bits: 24,
    setup,
    twin: instrument.inputs.geometry.twin_sha256,
  }),
);
