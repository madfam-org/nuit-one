// Exercise the shipping kernel and write numerical evidence, never recorded audio.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadGuitar } from './guitar-kernel.mjs';

const [out, rateText = '48000'] = process.argv.slice(2);
const rate = Number(rateText);
if (!out || ![44100, 48000, 96000].includes(rate))
  throw new Error('Usage: node tools/guitar-audit.mjs output-directory [44100|48000|96000]');
const {
  twin,
  instrument: { baseSetup, buildInstrument, inputs },
  solver: { GuitarModel },
  body: { bodyModes, Resonator },
} = await loadGuitar();
mkdirSync(out, { recursive: true });
const save = (file, data) => writeFileSync(resolve(out, file), data, { flag: 'wx' });

// 35 to 500 ms, Hann window. Evaluate only bins around the expected fundamental.
// Quadratic interpolation of log magnitude reduces resolution bias.
function fundamental(left, right, expected) {
  const offset = Math.round(rate * 0.035);
  const x = new Float64Array(left.length - offset);
  for (let i = 0; i < x.length; i++)
    x[i] = ((left[i + offset] + right[i + offset]) * (1 - Math.cos((2 * Math.PI * i) / (x.length - 1)))) / 4;
  const df = rate / (rate > 48000 ? 131072 : 65536);
  function logMagnitude(k) {
    const c = 2 * Math.cos((2 * Math.PI * k * df) / rate);
    let a = 0,
      b = 0;
    for (let i = 0; i < x.length; i++) {
      const y = x[i] + c * a - b;
      b = a;
      a = y;
    }
    return Math.log(Math.max(1e-20, a * a + b * b - c * a * b)) / 2;
  }
  let best = -Infinity,
    peak = 0;
  for (let k = Math.floor((expected * 0.973) / df); k <= Math.ceil((expected * 1.027) / df); k++) {
    const v = logMagnitude(k);
    if (v > best) {
      best = v;
      peak = k;
    }
  }
  const lo = logMagnitude(peak - 1),
    hi = logMagnitude(peak + 1);
  return df * (peak + (lo - hi) / (2 * (lo + hi - 2 * best)));
}

const round = (x) => Number(x.toFixed(6));
for (const referenceHz of [432, 440]) {
  const instrument = buildInstrument(twin, { ...baseSetup, referenceHz });
  const guitar = new GuitarModel(instrument, rate);
  const left = new Float32Array(rate / 2),
    right = left.slice();
  const results = [];
  for (const course of instrument.courses) {
    for (const stop of course.stops) {
      guitar.schedule([
        { string: course.number, fret: stop.fret, onset: 0, duration: 1.9, velocity: 84, pickMm: 112, palm: 0 },
      ]);
      guitar.render(left, right);
      const expected = referenceHz * 2 ** ((stop.midi - 69) / 12);
      const measured = fundamental(left, right, expected);
      const peak = left.reduce((v, x, i) => Math.max(v, Math.abs(x), Math.abs(right[i])), 0);
      const power = left.reduce((v, x, i) => v + x * x + right[i] ** 2, 0) / (2 * left.length);
      if (!Number.isFinite(measured) || !(peak > 0 && peak < 1))
        throw new Error(`Invalid render at ${course.id} fret ${stop.fret}`);
      results.push({
        string: course.number,
        fret: stop.fret,
        midi: stop.midi,
        mm: round(1000 * stop.length),
        newtons: round(stop.tension),
        stringHz: round(stop.fundamental),
        expectedHz: round(expected),
        peakHz: round(measured),
        cents: round(1200 * Math.log2(measured / expected)),
        peak: round(peak),
        rmsDb: round(10 * Math.log10(power)),
      });
    }
  }
  const errors = results.map((r) => Math.abs(r.cents)).sort((a, b) => a - b);
  const quantile = (p) => {
    const x = p * (errors.length - 1),
      i = Math.floor(x);
    return round(errors[i] + (x - i) * (errors[i + 1] - errors[i]));
  };
  const summary = {
    rate,
    referenceHz,
    positions: results.length,
    median: quantile(0.5),
    p95: quantile(0.95),
    max: errors.at(-1),
  };
  console.log(JSON.stringify(summary));
  save(
    `pitch-${referenceHz}.json`,
    `${JSON.stringify({ summary, twin: inputs.geometry.twin_sha256, results }, null, 2)}\n`,
  );
  if (summary.max > 7 || summary.p95 > 3.5) process.exitCode = 1;
}

// One N s into each isolated bridge coordinate at nominal dimensions.
// The midpoint force solver sees half the instantaneous jump in velocity.
// Pressure is sampled by the application after the damped rotation.
const modes = bodyModes(buildInstrument(twin));
for (const channel of ['common', 'roll']) {
  const response = new Resonator(modes[channel], rate);
  const buffer = Buffer.alloc(16 * rate);
  buffer.writeDoubleLE(response.mobility * 0.5);
  for (let i = 1; i < rate; i++) {
    response.advance(i === 1 ? 1 : 0);
    buffer.writeDoubleLE(response.velocity, 8 * i);
    buffer.writeDoubleLE(response.pressure, 8 * (rate + i));
  }
  save(`${channel}-${rate}.f64le`, buffer);
}
