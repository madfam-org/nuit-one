// Local CAD sensitivity test. No source recording or score metadata crosses
// into a registered pack. Only use study folders made by compile-guitar.py.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadGuitar } from './guitar-kernel.mjs';

const [out, ...folders] = process.argv.slice(2);
if (!out || !folders.length) throw new Error('Usage: node tools/guitar-study.mjs new-folder study-folder …');
const {
  twin,
  instrument: { baseSetup, buildInstrument, inputs },
  solver: { GuitarModel, framesFor },
  body: { bodyModes },
  render: { waveFile },
} = await loadGuitar();
const model = buildInstrument(twin);
const rate = 48000;
const hits = [
  [6, 0, 0.06, 0.7, 106],
  [4, 1, 0.94, 0.73, 90],
  [3, 0, 1.83, 0.84, 95],
  [1, 0, 1.83, 0.84, 59],
].map(([string, fret, onset, duration, pickMm]) => ({ string, fret, onset, duration, pickMm, palm: 0, velocity: 85 }));
const taps = [
  { kind: 'golpe', time: 2.96, strength: 0.7 },
  { kind: 'tambora', time: 3.55, strength: 0.72 },
  { kind: 'percussive', time: 4.14, strength: 0.67 },
];
const n = framesFor(hits, rate, taps);
const get = (p, name) => JSON.parse(readFileSync(resolve(p, name), 'utf8'));
const sha = (x) => createHash('sha256').update(x).digest('hex');
function take(data) {
  const { shape } = data;
  const settings = { ...baseSetup, depthMm: shape.depth_mm, holeMm: shape.port_diameter_mm, plateMm: shape.top_mm };
  const modes = bodyModes({ ...model, setup: settings }, data);
  const g = new GuitarModel(model, rate, modes);
  const left = new Float32Array(n),
    right = left.slice();
  g.schedule(hits, taps);
  g.render(left, right);
  const bytes = new Uint8Array(waveFile({ left, right, rate }));
  return {
    left,
    right,
    bytes,
    values: {
      model: data.model,
      assembly: data.assembly,
      study: data.study,
      sha256: sha(bytes),
      litres: modes.volume * 1000,
      centreHz: modes.common.slice(1, 4).map((p) => p[0]),
      rollHz: modes.roll[0][0],
    },
  };
}

mkdirSync(out);
const all = [];
const save = (f, data) => writeFileSync(resolve(out, f), data, { flag: 'wx' });
const base = take({
  ...inputs,
  model: inputs.geometry.model_sha256,
  assembly: inputs.assembly_digest,
  study: inputs.geometry.preset,
});
save('00.wav', base.bytes);
all.push({ ...base.values, file: '00.wav' });
for (const [i, dir] of folders.entries()) {
  const data = get(dir, 'study.json');
  const proof = get(dir, 'PROVENANCE.json');
  if (
    data.reference !== inputs.geometry.twin_sha256 ||
    proof.model.sha256 !== data.model ||
    proof.assembly_digest !== data.assembly ||
    proof.source.commit !== inputs.geometry.commit ||
    !/^[a-z0-9-]+$/.test(data.study) ||
    data.study !== proof.preset.id ||
    data.model !== sha(readFileSync(resolve(dir, `classical-guitar.${data.study}.glb`)))
  )
    throw new Error('Changed experiment');
  const sample = take(data);
  let reference = 0,
    delta = 0;
  // Measure the plucks only. The three taps keep their own body-relative sites.
  for (let j = 0; j < Math.floor(2.9 * rate); j++) {
    reference += base.left[j] ** 2 + base.right[j] ** 2;
    delta += (sample.left[j] - base.left[j]) ** 2 + (sample.right[j] - base.right[j]) ** 2;
  }
  if (!(delta > 0 && Number.isFinite(delta) && reference > 0) || sample.values.sha256 === base.values.sha256)
    throw new Error(`No finite change in plucks for ${data.study}`);
  const file = `${String(i + 1).padStart(2, '0')}.wav`;
  save(file, sample.bytes);
  all.push({ ...sample.values, file, relativePluckRms: Math.sqrt(delta / reference) });
}
save(
  'study.json',
  `${JSON.stringify(
    { rate, hits, taps, twin: inputs.geometry.twin_sha256, commons: inputs.commons, results: all },
    null,
    2,
  )}\n`,
);
console.log(`${all.length} builds, fixed gestures. ${n} frames per build.`);
