import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { indexTwin, isTwinData } from '@nuit-one/stage';
import { describe, expect, it } from 'vitest';
import { CLASSICAL_GUITAR_PROVENANCE_URL, CLASSICAL_GUITAR_TWIN_URL } from '../twin.js';
import { bodyModes } from './body.js';
import { baseSetup, buildInstrument, inputs, partial, readGuitar } from './instrument.js';
import { HIGH_HZ, LOW_HZ, measureTaps, STEP_HZ, tapNames } from './measure.js';
import { normalModes, solveBody } from './plate.js';
import maps from './shapes.json';

const local = (path: string) => readFileSync(new URL(`../../../../static${path}`, import.meta.url));
const bytes = new Uint8Array(local(CLASSICAL_GUITAR_TWIN_URL));
const twin: unknown = JSON.parse(new TextDecoder().decode(bytes));
if (!isTwinData(twin)) throw new Error('Missing classical neck');
const original = twin;
const index = indexTwin(original);
const instrument = buildInstrument(original);

describe('compiled solid and sound inputs', () => {
  it('pins the same pack as the visible stage, and refuses even a valid JSON edit', async () => {
    const proof = JSON.parse(local(CLASSICAL_GUITAR_PROVENANCE_URL).toString());
    expect(inputs.geometry.commit).toBe(proof.source.commit);
    expect(inputs.geometry.model_sha256).toBe(proof.model.sha256);
    expect(inputs.geometry.twin_sha256).toBe(proof.twin.sha256);
    const folder = CLASSICAL_GUITAR_TWIN_URL.slice(0, CLASSICAL_GUITAR_TWIN_URL.lastIndexOf('/') + 1);
    const hash = createHash('sha256')
      .update(local(folder + proof.model.file))
      .digest('hex');
    expect(hash).toBe(inputs.geometry.model_sha256);
    await expect(readGuitar(bytes.buffer)).resolves.toEqual(original);
    const changed = new Uint8Array([...bytes, 32]);
    await expect(readGuitar(changed.buffer)).rejects.toThrow('geometry');
    expect(inputs.geometry.status).toBe('unmeasured');
    expect(inputs.studies['finger-pluck'].from_saddle_mm).toBeGreaterThan(
      inputs.studies['bridge-pluck'].from_saddle_mm,
    );
    expect(inputs.notice).toContain('MIT License');
  });

  it.each([432, 440])('uses all 120 positions, six gauges and the fret crown at A4 = %i', (referenceHz) => {
    const model = buildInstrument(original, { ...baseSetup, referenceHz });
    expect(model.courses).toHaveLength(6);
    for (const course of model.courses) {
      const line = index.string(course.id);
      if (!line) throw new Error(course.id);
      const open = course.stops[0];
      expect(open.length * 1000).toBeCloseTo(line.length, 7);
      expect(open.fundamental).toBeCloseTo(referenceHz * 2 ** ((open.midi - 69) / 12), 8);
      expect(course.stops).toHaveLength(20);
      expect(course.diameterMm).toBe(inputs.strings[course.id as keyof typeof inputs.strings].diameter_mm);
      for (const [i, stop] of course.stops.entries()) {
        expect(stop.fundamental).toBeGreaterThan(course.stops[i - 1]?.fundamental ?? 0);
        expect(partial(stop, 2)).toBeGreaterThan(2 * stop.fundamental);
        if (i === 19) expect(stop.wire).toBeNull();
        else expect(stop.wire?.clearance).toBeGreaterThan(0);
        if (!i) continue;
        const previous = course.stops[i - 1];
        const change = stop.drop - (previous.drop * stop.spanMm) / previous.spanMm;
        expect(change).toBeCloseTo(previous.wire?.clearance ?? 0, 8);
        const crossing = line.fretById.get(`fret_${i}`);
        expect(stop.spanMm).toBeCloseTo(line.length - (crossing?.distance ?? 0), 3);
        expect(stop.length * 1000).toBeGreaterThan(stop.spanMm);
        expect(stop.tension).toBeGreaterThan(open.tension);
      }
      expect(course.stops[12].touch).toBe(2);
    }
  });

  it('changing the crown under the same named note changes tension, pitch and contact', () => {
    const playables = original.playables.map((p) =>
      p.id === 'fret_5'
        ? {
            ...p,
            contact: {
              ...p.contact,
              origin: [p.contact.origin[0], p.contact.origin[1], p.contact.origin[2] + 0.12] as const,
            },
          }
        : p,
    );
    const before = instrument.courses[2],
      after = buildInstrument({ ...original, playables }).courses[2];
    expect(after.stops[4].wire?.clearance).toBeLessThan(before.stops[4].wire?.clearance ?? 0);
    expect(after.stops[5].midi).toBe(before.stops[5].midi);
    expect(after.stops[5].length).toBeLessThan(before.stops[5].length);
    expect(after.stops[5].tension).toBeLessThan(before.stops[5].tension);
    expect(after.stops[5].fundamental).not.toBe(before.stops[5].fundamental);
    expect(after.stops[6]).toEqual(before.stops[6]);
  });

  it('rejects nonphysical settings and missing string geometry', () => {
    expect(() => buildInstrument(original, { ...baseSetup, depthMm: 0 })).toThrow();
    expect(() =>
      buildInstrument({ ...original, playables: original.playables.filter((p) => p.id !== 'string_6') }),
    ).toThrow();
    expect(() => buildInstrument({ ...original, model: { ...original.model, sha256: 'wrong' } })).toThrow();
  });
  it('keeps the neck independent of the meshed cavity, top, bridge and bracing', () => {
    const baseline = bodyModes(instrument);
    function vary(changes: Partial<typeof baseSetup>) {
      return bodyModes(buildInstrument(original, { ...baseSetup, ...changes }));
    }
    expect(baseline.neckHz).toBeCloseTo(73.616, 2);
    expect(baseline.common[1][0]).toBeCloseTo(100.82, 1);
    expect(baseline.common[2][0]).toBeCloseTo(183.53, 1);
    expect(baseline.common[3][0]).toBeCloseTo(235.34, 1);
    expect(baseline.roll[0][0]).toBeCloseTo(223.53, 1);
    expect(baseline.volume * 1000).toBeCloseTo(12.28074, 4);
    expect(vary({ fanPercent: 70 }).roll[0][0]).toBeLessThan(baseline.roll[0][0] - 8);
    expect(vary({ fanPercent: 130 }).roll[0][0]).toBeGreaterThan(baseline.roll[0][0] + 10);
    expect(vary({ bridgePercent: 125 }).common[2][0]).toBeLessThan(baseline.common[2][0] - 3);
    expect(vary({ bridgePercent: 75 }).common[2][0]).toBeGreaterThan(baseline.common[2][0] + 3);
    expect(vary({ depthMm: 115 }).common[1][0]).toBeLessThan(baseline.common[1][0]);
    expect(vary({ holeMm: 94 }).common[1][0]).toBeGreaterThan(baseline.common[1][0]);
    expect(vary({ plateMm: 3.3 }).common[2][0]).toBeGreaterThan(baseline.common[2][0]);
    expect(vary({ plateMm: 3.3 }).neckHz).toEqual(baseline.neckHz);
  });
});

describe('the attached soundbox', () => {
  it('rejects missing, substituted or displaced members', () => {
    for (const key of ['rim', 'back', 'soundboard', 'rosette', 'saddle', 'bridge', 'brace_fan_4', 'brace_back_2']) {
      expect(() => buildInstrument({ ...original, nodes: original.nodes.filter((n) => n.name !== key) })).toThrow(
        'geometry',
      );
      const nodes = original.nodes.map((n) =>
        n.name === key ? { ...n, source: { type: 'cartridge' as const, slug: 'foreign', part: key } } : n,
      );
      expect(() => buildInstrument({ ...original, nodes })).toThrow('geometry');
    }
    const playables = original.playables.map((p) =>
      p.id === 'string_1' && p.saddle ? { ...p, saddle: [p.saddle[0] + 1, p.saddle[1], p.saddle[2]] as const } : p,
    );
    expect(() => buildInstrument({ ...original, playables })).toThrow('geometry');
  });

  it('binds the shape fields to this assembly and agrees with the exact CAD within 0.1%', () => {
    const { body, shape } = inputs;
    expect(maps.twin_sha256).toEqual(inputs.geometry.twin_sha256);
    for (const key of ['top', 'rock', 'back'] as const) {
      expect(maps[key].scale).toHaveLength(body[key].hz.length);
      expect(atob(maps[key].pixels)).toHaveLength(maps.width * maps.height * maps[key].scale.length);
    }
    expect(Object.keys(shape.brace_beds_mm)).toHaveLength(14);
    expect(shape.bridge_area_mm2).toBeCloseTo(5336, 1);
    expect(shape.port_mm[0]).toBe(503);
    expect(shape.bridge_arm_mm).toBeCloseTo(23.2, 2);
    expect(shape.tail_mm).toBe(165);
    expect(Math.abs(shape.cavity_mm3 / 12286390.912 - 1)).toBeLessThan(0.001);
  });

  it('solves a non-diagonal mass matrix and preserves work', () => {
    const m = [Float64Array.of(2, 1), Float64Array.of(1, 3)];
    const k = [Float64Array.of(10, 2), Float64Array.of(2, 17)];
    const f = [2, -3];
    const modes = normalModes(m, k, f);
    for (const { hz, weights: w, drive } of modes) {
      for (const i of [0, 1]) {
        expect(k[i][0] * w[0] + k[i][1] * w[1]).toBeCloseTo(hz * hz * (m[i][0] * w[0] + m[i][1] * w[1]), 9);
      }
      expect(2 * w[0] ** 2 + 2 * w[0] * w[1] + 3 * w[1] ** 2).toBeCloseTo(1, 9);
      expect(drive).toBeCloseTo(2 * w[0] - 3 * w[1], 10);
    }
    expect(modes.reduce((s, x) => s + x.drive ** 2, 0)).toBeCloseTo(42 / 5, 8);
    expect(() => normalModes([Float64Array.of(-1)], [Float64Array.of(1)], [1])).toThrow('mass');
  });

  it('retains the rank-one air system and mass-normalised saddle response', () => {
    const { common, roll, portHz } = solveBody(baseSetup);
    const { top, back, rock } = inputs.body;
    expect(common).toHaveLength(1 + top.hz.length + back.hz.length);
    expect(roll.map((m) => m.hz)).toEqual(rock.hz);
    const dry = [0, ...top.hz, ...back.hz].sort((a, b) => a - b);
    for (let i = 0; i < common.length; i++) {
      const { hz, weights } = common[i];
      expect(hz).toBeGreaterThanOrEqual(dry[i] - 1e-6);
      expect(hz).toBeLessThanOrEqual((dry[i + 1] ?? Infinity) + 1e-6);
      expect(weights.reduce((sum, v) => sum + v * v, 0)).toBeCloseTo(1, 9);
    }
    expect(Math.sqrt(common.reduce((s, m) => s + (m.weights[0] * m.hz) ** 2, 0))).toBeCloseTo(portHz, 6);
    expect(common.reduce((s, m) => s + m.drive ** 2, 0)).toBeCloseTo(
      top.drive.reduce((s, x) => s + x * x, 0),
      7,
    );
  });

  it('compares distinct taps at a shared level, and recomputes for the active setup', () => {
    const nominal = measureTaps(instrument);
    const heavy = measureTaps(buildInstrument(original, { ...baseSetup, fanPercent: 130 }));
    expect(nominal.map((x) => x.kind)).toEqual(tapNames);
    const maxima = nominal.map(({ db }) => Math.max(...db));
    expect(Math.max(...maxima)).toBe(0);
    expect(Math.min(...maxima)).toBeLessThan(-1);
    for (const [i, { db, peakHz }] of nominal.entries()) {
      expect(db).toHaveLength(1 + (HIGH_HZ - LOW_HZ) / STEP_HZ);
      expect(db.every(Number.isFinite)).toBe(true);
      expect(db[(peakHz - LOW_HZ) / STEP_HZ]).toBe(maxima[i]);
      expect(db).not.toEqual(nominal[(i + 1) % nominal.length].db);
      expect(db).not.toEqual(heavy[i].db);
    }
  });

  it('all listening-control corners have ordered modes, positive masses and finite radiation', () => {
    for (const depthMm of [78, 118])
      for (const holeMm of [74, 96])
        for (const plateMm of [2.2, 3.3])
          for (const fanPercent of [70, 130])
            for (const bridgePercent of [75, 125]) {
              const setup = { ...baseSetup, depthMm, holeMm, plateMm, fanPercent, bridgePercent };
              const x = solveBody(setup);
              for (const modes of [x.common, x.roll]) {
                expect(modes[0].hz).toBeGreaterThan(50);
                expect(modes.every((m, i) => !i || m.hz > modes[i - 1].hz)).toBe(true);
              }
              const { common, roll } = bodyModes(buildInstrument(original, setup));
              expect(
                [...common, ...roll].every(([f, q, g, r]) => f > 0 && q > 1 && g >= 0 && Number.isFinite(g + r)),
              ).toBe(true);
            }
  });
});
