import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Attacks, liveSettings, RATE, sameGesture } from './attack.js';
import { take } from './capture.js';
import { sampleDisc } from './circle.js';
import type { Catalogue, Program, Settings, Span } from './contract.js';
import {
  appliedContact,
  defaults,
  effortLevels,
  hasCleanPath,
  hasContact,
  hasCourses,
  hasLowReeds,
  isAerial,
  linkedGesture,
  naturalContact,
  readMix,
  readPercent,
  readShift,
  readSweep,
  settings,
  shareResponse,
  usesAir,
} from './gesture.js';
import { actionFor, chokeGroup, familyName, grid, initial, note, pageFor } from './keys.js';
import { getPlayer } from './load.js';
import { wireRenderer } from './resonance.js';

const dir = new URL('../../../static/instruments/', import.meta.url);
const read = (name: string) => readFileSync(new URL(name, dir));
const catalogue: Catalogue = JSON.parse(read('catalogue.json').toString());
function program(slug: string): Program {
  return JSON.parse(gunzipSync(read(`programs/${slug}.json.gz`)).toString());
}
const guitar = program('classical-guitar');

describe('released programs', () => {
  it('lists every ranked instrument and companion with a unique identity', () => {
    const entries = catalogue.instruments;
    expect(entries.length).toBeGreaterThanOrEqual(62);
    expect(entries.filter((row) => row.rank !== null).map((row) => row.rank)).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1),
    );
    expect(entries.reduce((sum, row) => sum + row.ports, 0)).toBeGreaterThanOrEqual(3575);
    expect(new Set(entries.map((it) => it.slug)).size).toBe(entries.length);
    expect(entries.find((it) => it.rank === 1)?.slug).toBe('classical-guitar');
  });

  it.each(catalogue.instruments)('loads a complete, digest-checked program and credits for $slug', async (item) => {
    const body = gunzipSync(read(`programs/${item.slug}.json.gz`));
    expect(createHash('sha256').update(body).digest('hex')).toBe(item.sha256);
    expect(body.length).toBe(item.bytes);
    const model = JSON.parse(body.toString()) as Program;
    const net = model.instrument;
    expect(net.origin.commit).toBe(item.assembly);
    expect(net.origin.status).toBe('unmeasured');
    expect(net.origin.slug).toBe(item.slug);
    expect(net.ports.length).toBe(item.ports);
    expect(net.systems.length).toBe(item.elements);
    expect(net.ports[initial(net)]).toBeDefined();
    expect(read(`credits/${item.slug}.md`).toString()).toContain(item.name.en);
    expect(familyName(net.family, 'es')).not.toContain('-');
    expect(net.actuator.kind).toBe(item.action);
    expect(hasLowReeds(net)).toBe(item.slug === 'reed-organ');
    expect(isAerial(net)).toBe(item.slug === 'theremin');
    expect(readMix(item.slug, '0')).toBe(item.slug === 'synthesizer' ? 0 : null);
    expect(hasCleanPath(net)).toBe(item.slug === 'electric-guitar');
    const params = new URLSearchParams('signal=clean&effort=30&contact=72&fit=36&shift=27.067891');
    const linked = linkedGesture(net, params, initial(net));
    expect(linked.effort).toBe(0.3);
    expect(linked.contact).toBe(hasContact(net, initial(net)) ? 0.72 : null);
    expect(linked.calibration).toBe(item.observations ? 0.36 : 0);
    expect(settings(linked).cents).toBeCloseTo(27.067891, 6);
    expect(linked.technique).toBe(hasCleanPath(net) ? 'clean' : 'main');
    const control = settings(defaults(net, '400'));
    if (!usesAir(net)) {
      expect(control.airRiseMs).toBeUndefined();
      return;
    }
    const api = await getPlayer(new URL('player/', dir).href);
    expect(control.airRiseMs).toBe(400);
    expect(settings(defaults(net)).airRiseMs).toBeUndefined();
    const port = initial(net);
    const raised = { port, settings: liveSettings(control, 1) };
    const plain = { port, settings: liveSettings(settings(defaults(net)), 1) };
    expect(sameGesture(raised, plain)).toBe(false);
    const voice = api.prepare(model, port, raised.settings);
    expect(voice.c.airRise).toBe(0.4);
    expect(voice.c.reservoir).toBe(item.action === 'bellows');
    expect(voice.c.velocity).toBe(0.75);
  });

  it('keeps low reeds optional for every organ key and shares the inspected register', async () => {
    const organ = program('reed-organ');
    const engine = await getPlayer(new URL('player/', dir).href);
    const query = new URLSearchParams('register=main&air=1400&effort=68');
    const primary = linkedGesture(organ.instrument, query);
    expect(primary.register).toBe(false);
    expect(primary.airRiseMs).toBe(1400);
    expect(primary.effort).toBe(0.68);
    expect(linkedGesture(program('drum-kit').instrument, query).register).toBe(true);
    const both = linkedGesture(organ.instrument, new URLSearchParams('effort=68&air=1400'));
    expect(both.register).toBe(true);
    for (const [i, port] of organ.instrument.ports.entries()) {
      const a = engine.prepare(organ, i, settings(primary));
      const b = engine.prepare(organ, i, settings(both));
      expect(a.f0).toBe(b.f0);
      expect(a.c.register).toBe(false);
      expect(b.c.register).toBe(true);
      expect(a.ids).toEqual([port.sources[0]]);
      expect(b.ids).toEqual(port.sources);
      shareResponse(query, a);
      expect(query.get('register')).toBe('main');
      shareResponse(query, b);
      expect(query.has('register')).toBe(false);
    }
  });

  it('keeps the hand motion in the take when the next gesture changes', async () => {
    const theremin = program('theremin');
    const api = await getPlayer(new URL('player/', dir).href);
    const query = new URLSearchParams('port=33&effort=68&to=45&sweep=1000');
    const g = linkedGesture(theremin.instrument, query);
    const input = liveSettings(settings(g), 1);
    const start = { port: 33, settings: input };
    expect(input.sweep).toEqual({ to: 45, ms: 1000 });
    expect(sameGesture(start, structuredClone(start))).toBe(true);
    expect(settings(g, 0.68, 45).sweep).toBeUndefined();
    const voice = api.prepare(theremin, start.port, input);
    const sample = take(1, voice, api);
    const heard = sample.at(0.5, false);
    expect(heard.sweep?.hz).toBeCloseTo(605.45925, 3);
    expect(heard.sweep?.distanceMm).toBeCloseTo(104.322204, 3);
    expect(sample.at(1.75).sweep?.hz).toBeCloseTo(880, 3);
    expect(sample.at(0.5).sweep).toEqual(heard.sweep);
    expect(api.sweepAt(voice, 0.5)).toEqual(heard.sweep);
    g.travel = 2000;
    expect(sameGesture(start, { port: 33, settings: liveSettings(settings(g), 1) })).toBe(false);
    g.travel = 1000;
    g.target = 0;
    expect(sameGesture(start, { port: 33, settings: liveSettings(settings(g), 1) })).toBe(false);
    const copy = new URLSearchParams('port=33&mix=50&to=0&sweep=123');
    shareResponse(copy, voice);
    expect(copy.toString()).toBe(query.toString());
    expect(linkedGesture(guitar.instrument, query).target).toBeNull();
    shareResponse(copy);
    expect(copy.toString()).toBe('port=33');
  });

  it('keeps the start and end frequencies when an antenna is retuned', async () => {
    const theremin = program('theremin');
    const api = await getPlayer(new URL('player/', dir).href);
    for (const shift of [-1200, -31.766654, 0, 100.5, 1200]) {
      const params = new URLSearchParams(`port=33&to=45&sweep=1375&shift=${shift}`);
      const hand = linkedGesture(theremin.instrument, params);
      const v = api.prepare(theremin, 33, settings(hand));
      expect(api.sweepAt(v, 0)?.hz).toBeCloseTo(440 * 2 ** (shift / 1200), 5);
      expect(api.sweepAt(v, 1.375)?.hz).toBeCloseTo(880 * 2 ** (shift / 1200), 5);
      shareResponse(params, v);
      expect(params.get('shift')).toBe(shift ? String(shift) : null);
      expect(linkedGesture(guitar.instrument, params).reference).toBeCloseTo(440 * 2 ** (shift / 1200), 5);
    }
    for (const bad of ['1200.1', '-1201', '-1e2', '1.0020001', '1&shift=2', 'Infinity', '']) {
      expect(readShift(new URLSearchParams('shift=' + bad))).toBeNull();
    }
  });

  it('preserves the contact and retuning of an actual strike through the link', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    for (const [slug, port, technique, point] of [
      ['classical-guitar', 62, 'main', 0.02],
      ['classical-guitar', 62, 'nail', 0.88],
      ['classical-guitar', 62, 'tasto', 0.52],
      ['violin', 1, 'pizzicato', 0.02],
      ['piano', 48, 'mute', 0.02],
      ['tabla', 4, 'main', 0.02],
    ] as const) {
      const model = program(slug);
      const g = defaults(model.instrument);
      Object.assign(g, { technique, contact: 0.02, effort: 0.43, calibration: 0, reference: 412.3 });
      const v = api.prepare(model, port, settings(g));
      const query = new URLSearchParams('signal=clean&contact=68&fit=73&effort=98');
      shareResponse(query, v);
      expect(query.get('signal')).toBeNull();
      expect(query.get('contact')).toBe(String(point * 100));
      expect(query.get('fit')).toBe(model.instrument.response.ids ? '0' : null);
      const copy = linkedGesture(model.instrument, query, port);
      expect(copy.technique).toBe(technique);
      const replay = api.prepare(model, port, settings(copy));
      expect(replay.f0).toBeCloseTo(v.f0, 5);
      expect(replay.c.velocity).toBe(0.43);
      expect(replay.contact).toBe(point);
      for (const span of api.observer(replay)(0.15).span) expect(appliedContact(replay, span)).toBe(point);
      shareResponse(query);
      expect(query.toString()).toBe('');
    }
  });

  it('rejects ambiguous controls and ignores contact on non-impact gestures', () => {
    for (const key of ['effort', 'fit', 'contact', 'hardness'] as const) {
      for (const input of ['01', '1.5', '-0', '101', '1e1', ' 40', '+15', '']) {
        expect(readPercent(new URLSearchParams({ [key]: input }), key)).toBeNull();
      }
      expect(readPercent(new URLSearchParams(key + '=27&' + key + '=31'), key)).toBeNull();
    }
    const q = new URLSearchParams('contact=76&effort=1&fit=0&technique=nail');
    const flute = linkedGesture(program('flute').instrument, q);
    expect(flute.contact).toBeNull();
    expect(flute.technique).toBe('main');
    expect(flute.calibration).toBe(0);
    expect(flute.effort).toBe(0.01);
    expect(linkedGesture(program('tambourine').instrument, q, 1).contact).toBeNull();
    for (const value of [0, 1, 99, 100])
      expect(readPercent(new URLSearchParams('contact=' + value), 'contact')).toBeNull();
  });

  it('uses the selected mallet, playing point and short wind articulation after a round trip', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    for (const [slug, key, text] of [
      ['bell', 0, 'contact=2&hardness=0&effort=70'],
      ['clarinet', 9, 'technique=short&hardness=81&effort=38'],
      ['trumpet', 6, 'technique=mute&effort=56'],
      ['classical-guitar', 62, 'technique=nail&hardness=100'],
      ['mandolin', 7, 'stroke=reverse&contact=67&hardness=57&effort=37'],
    ] as const) {
      const model = program(slug);
      const open = (params: URLSearchParams) =>
        api.prepare(model, key, { ...settings(linkedGesture(model.instrument, params, key)), seconds: 0.23 });
      const input = new URLSearchParams(text);
      const v = open(input);
      const output = new URLSearchParams();
      shareResponse(output, v);
      for (const [k, value] of input) expect(output.get(k)).toBe(value);
      expect(api.render(open(output))).toEqual(api.render(v));
      if (slug === 'bell') {
        expect(v.contact).toBeGreaterThan(0.02);
        expect(api.contactPoint(v.net, v.system, v.port, v.c)).toBe(v.contact);
      }
      if (slug === 'clarinet') expect(v.c.end).toBe(0.179);
      if (slug === 'trumpet') expect(v.c.technique).toBe('mute');
      if (slug === 'mandolin') {
        expect(hasCourses(v.net)).toBe(true);
        expect(v.crossings?.[1].seconds).toBeCloseTo(0.002963, 6);
      }
    }
    const nail = settings(linkedGesture(guitar.instrument, new URLSearchParams('technique=nail'), 62));
    expect(api.prepare(guitar, 62, nail).c.hardness).toBe(0.89);
    const synth = program('synthesizer').instrument;
    const ignored = linkedGesture(synth, new URLSearchParams('stroke=reverse&hardness=0'));
    expect(ignored.stroke).toBe('together');
    expect(ignored.hardness).toBeNull();
    const tabla = program('tabla');
    for (let i = 0; i < tabla.instrument.ports.length; i++) {
      const v = api.prepare(tabla, i, {});
      expect(naturalContact(v.net, i)).toBe(v.contact);
    }
  });

  it('keeps fixed notes when a handoff lacks a complete, distinct sweep', () => {
    for (const p of [
      'port=33&to=45',
      'port=33&sweep=500',
      'to=12&sweep=500',
      'port=33&to=33&sweep=500',
      'port=0&to=61&sweep=500',
      'port=61&to=2&sweep=500',
      'port=0&to=1&sweep=99',
      'port=0&to=1&sweep=2401',
      'port=1&to=0&sweep=120.5',
      'port=2&to=00&sweep=500',
      'port=1&to=3&to=4&sweep=500',
    ]) {
      expect(readSweep('theremin', new URLSearchParams(p))).toBeNull();
    }
    expect(readSweep('theremin', new URLSearchParams('port=60&to=0&sweep=2400'))).toEqual({ to: 0, ms: 2400 });
    expect(readSweep('theremin', new URLSearchParams('port=0&to=60&sweep=100'))).toEqual({ to: 60, ms: 100 });
  });

  it('retains the played oscillator choice and effort without leaking them to another instrument', async () => {
    const synth = program('synthesizer');
    const api = await getPlayer(new URL('player/', dir).href);
    const params = new URLSearchParams('view=inspect&signal=clean');
    const notes = new Set<string>();
    for (const mix of [0, 1, 37, 50, 99, 100]) {
      const source = new URLSearchParams(`mix=${mix}&effort=68`);
      const gesture = linkedGesture(synth.instrument, source);
      const made = api.prepare(synth, 24, liveSettings(settings(gesture), 13));
      expect(made.c.oscillatorMix).toBe(mix / 100);
      expect(made.c.velocity).toBe(0.68);
      notes.add(JSON.stringify(made.waves));
      gesture.oscillatorMix = 0.5;
      shareResponse(params, made);
      expect(params.toString()).toBe(`view=inspect&effort=68&mix=${mix}`);
      expect(linkedGesture(guitar.instrument, params).oscillatorMix).toBeNull();
    }
    expect(notes.size).toBe(6);
    shareResponse(params);
    expect(params.toString()).toBe('view=inspect');
    for (const v of ['', '-1', '0.5', '00', '70 ', '101', '1e2', 'NaN']) {
      expect(readMix('synthesizer', v)).toBeNull();
    }
  });

  it('names the requested playing action, including the selected port', () => {
    expect(actionFor(program('violin').instrument, 'pizzicato')).toBe('pluck');
    expect(actionFor(program('violin').instrument, 'main')).toBe('bow');
    expect(actionFor(program('hurdy-gurdy').instrument, 'main')).toBe('play');
    expect(actionFor(program('tambourine').instrument, 'main', 0)).toBe('strike');
    expect(actionFor(program('tambourine').instrument, 'main', 1)).toBe('shake');
    expect(actionFor(program('mandolin').instrument, 'main')).toBe('pluck');
    expect(actionFor(program('xylophone').instrument, 'main')).toBe('strike');
  });

  it('reports whether the worker really applied the requested guitar response', async () => {
    const model = program('electric-guitar');
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, model);
    for (const [fit, expected] of [
      [1, false],
      [2, true],
      [0, false],
    ] as const) {
      const query = new URLSearchParams('signal=clean&fit=' + fit);
      const controls = linkedGesture(model.instrument, query, 22);
      const args = liveSettings(settings(controls), 22);
      const { header } = pool.strike({ port: 22, settings: args });
      expect(header.c.technique).toBe('clean');
      expect(header.fitApplied).toBe(expected);
      expect(header.fitApplied).toBe(!!api.prepare(model, 22, args).fit);
      expect(header).not.toHaveProperty('fit');
    }
  });

  it('shares the played guitar path and effort even when the next gesture changes', async () => {
    const model = program('electric-guitar');
    const net = model.instrument;
    const api = await getPlayer(new URL('player/', dir).href);
    const selected = new URLSearchParams('signal=clean&effort=30');
    const controls = linkedGesture(net, selected);
    const origin = { port: 48, settings: liveSettings(settings(controls), 13) };
    const sound = api.prepare(model, origin.port, origin.settings);
    expect(effortLevels(net)).toEqual([0.3, 0.6]);
    expect(sound.c.technique).toBe('clean');
    controls.technique = 'main';
    const direct = { port: 48, settings: liveSettings(settings(controls), 13) };
    expect(sameGesture(origin, direct)).toBe(false);
    const other = api.prepare(model, direct.port, direct.settings);
    expect(other.f0).toBe(sound.f0);
    const a = new api.Renderer(sound).read(4800);
    const b = new api.Renderer(other).read(4800);
    expect(a[0].some((v, i) => Math.abs(v - b[0][i]) > 1e-5)).toBe(true);
    controls.effort = 0.6;
    const params = new URLSearchParams('view=inspect');
    shareResponse(params, sound);
    expect(params.toString()).toBe('view=inspect&signal=clean&effort=30');
    shareResponse(params, other);
    expect(params.toString()).toBe('view=inspect&effort=30');
    shareResponse(params);
    expect(params.toString()).toBe('view=inspect');
    for (const v of ['1', '60', '100'])
      expect(readPercent(new URLSearchParams({ effort: v }), 'effort')).toBe(Number(v));
    for (const v of ['00', '0', '101', '02', '+5', '0.3', '30%', 'NaN', '']) {
      expect(linkedGesture(net, new URLSearchParams({ effort: v })).effort).toBe(0.75);
    }
  });

  it('keeps the two release pins explicit and accepts only stepped air settings', () => {
    expect(catalogue.player_revision).toMatch(/^[0-9a-f]{40}$/);
    expect(catalogue.revision).toMatch(/^[0-9a-f]{40}$/);
    const air = catalogue.instruments.filter((i) =>
      ['jet', 'lip', 'flue', 'single-reed', 'double-reed', 'breath', 'bellows'].includes(i.action),
    );
    expect(air).toHaveLength(19);
    expect(air.reduce((total, row) => total + row.ports, 0)).toBe(602);
    const net = program('pan-flute').instrument;
    for (const air of ['-20', '', '00', '2001', 'NaN', 'Infinity', '1e3', '+100', '40ms', '9', '15']) {
      expect(settings(defaults(net, air)).airRiseMs).toBeUndefined();
    }
    expect(settings(defaults(net, '2000')).airRiseMs).toBe(2000);
  });

  it.each([
    'xylophone',
    'marimba',
    'glockenspiel',
    'vibraphone',
  ])('keeps the G5 motion independent of the mallet noise on %s', async (slug) => {
    const api = await getPlayer(new URL('player/', dir).href);
    const model = program(slug);
    const net = model.instrument;
    const port = net.ports.findIndex((p) => p.note === 79);
    expect(port).toBeGreaterThanOrEqual(0);
    const args = { ...liveSettings(settings(defaults(net)), 19), seconds: 0.32 };
    const voice = api.prepare(model, port, args);
    const dry = api.prepare(model, port, { ...args, texture: 0 });
    expect(voice.texture.length).toBeGreaterThan(0);
    expect(dry.texture).toHaveLength(0);
    expect(voice.f0).toBeCloseTo(783.991, 2);
    const heard = api.render(voice);
    const quiet = api.render(dry);
    expect(heard[0].some((v, i) => Math.abs(v - quiet[0][i]) > 1e-6)).toBe(true);
    const captured = take(19, voice, api);
    const reference = api.observer(dry);
    for (const stamp of [0.002, 0.1, 0.037, 0.1]) {
      const view = captured.at(stamp);
      expect(view.span.length).toBeGreaterThan(0);
      expect(view).toEqual(reference(stamp));
    }
  });

  it.each([
    'classical-guitar',
    'electric-guitar',
    'flute',
    'saxophone',
    'bassoon',
    'horn',
    'trombone',
    'tuba',
    'recorder',
  ])('preserves the motion and freeze clock after the fitted noise change on %s', async (slug) => {
    const api = await getPlayer(new URL('player/', dir).href);
    const model = program(slug);
    const net = model.instrument;
    const key = slug === 'recorder' ? 72 : ['bassoon', 'tuba'].includes(slug) ? 48 : 60;
    const port = net.ports.findIndex((p) => p.note === key);
    expect(port).toBeGreaterThanOrEqual(0);
    // A wind instrument's default vibrato and the gesture response also
    // depend on its slug. Hold both fixed to isolate the noise residual.
    const vibrato = usesAir(net) ? 4 : 0;
    const args = { ...liveSettings(settings(defaults(net)), 19), seconds: 0.28, vibrato, balance: false };
    const original = { ...model, instrument: { ...net, origin: { ...net.origin, slug: 'control' } } };
    const now = api.prepare(model, port, args);
    const before = api.prepare(original, port, args);
    expect(now.c.frames).toBe(before.c.frames);
    expect(now.c.seed).toBe(before.c.seed);
    const sound = api.render(now);
    const reference = api.render(before);
    expect(sound[0].some((v, i) => Math.abs(v - reference[0][i]) > 1e-6)).toBe(true);
    const captured = take(19, now, api);
    const previous = api.observer(before);
    for (const sample of [0, 1104, 8640, 96, 8640]) {
      const t = sample / RATE;
      expect(captured.at(t)).toEqual(previous(t));
    }
    const muted = { ...args, texture: 0 };
    const dry = api.render(api.prepare(model, port, muted));
    const control = api.render(api.prepare(original, port, muted));
    expect(Buffer.from(dry[0].buffer).equals(Buffer.from(control[0].buffer))).toBe(true);

    // Exercise the current playing path as well. With the response active,
    // removing texture must not alter a single resonator or freeze frame.
    const wet = api.prepare(model, port, { ...args, balance: true });
    const bare = api.prepare(model, port, { ...muted, balance: true });
    expect(wet.texture.length).toBeGreaterThan(0);
    expect(bare.texture).toHaveLength(0);
    expect(wet.balanced).toBe(bare.balanced);
    const current = take(19, wet, api);
    const withoutTexture = api.observer(bare);
    for (const t of [0.023, 0.18, 0.002]) {
      expect(current.at(t)).toEqual(withoutTexture(t));
    }
  });

  it('observes the same note as the streamed attack and an independent full render', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const net = guitar.instrument;
    const args = { ...liveSettings(settings(defaults(net)), 1), seconds: 0.32 };
    const voice = api.prepare(guitar, 0, args);
    expect(note(api.pitchColour(voice.f0).note)).toBe('E4');
    const reader = new api.Renderer(voice);
    const a = reader.read(4560),
      b = reader.read(reader.remaining);
    const all = api.render(api.prepare(guitar, 0, args));
    expect([...a[0], ...b[0]]).toEqual([...all[0]]);
    expect([...a[1], ...b[1]]).toEqual([...all[1]]);
    const observe = api.observer(voice);
    const first = observe(0.021);
    const captured = take(1, voice, api);
    const bands = captured.at(0.021, false);
    expect(bands.span).toEqual([]);
    expect(bands.board).toBeNull();
    expect(bands.levels).toEqual(first.levels);
    expect(bands.energy).toBe(first.energy);
    expect(bands.colours).toEqual(first.colours);
    expect(captured.at(0.021).board?.points).toEqual(first.board?.points);
    expect(first.frame).toEqual(1008);
    expect(first.span[0].kind).toBe('wire');
    const pts = first.board?.points.slice();
    expect(pts?.some((x) => x !== 0)).toBeTruthy();
    observe(0.2);
    expect(observe(0.021).board?.points).toEqual(pts);
  });
  it('continues the prepared attack sample-for-sample across the transferable boundary', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    const args = liveSettings(settings(defaults(guitar.instrument)), 1);
    const gesture = { port: 0, settings: args };
    const preview = pool.preview(gesture);
    const shown = structuredClone(preview, { transfer: preview.channels.map((c) => c.buffer) });
    expect(preview.channels[0].length).toBe(0);
    const note = { ...gesture, settings: Object.fromEntries(Object.entries(args).reverse()) };
    expect(sameGesture(note, gesture)).toBe(true);
    const part = pool.continue(note, shown.channels[0].length);
    expect(part.cursor).toBe(0.75 * RATE);
    expect(part.rate).toBe(RATE);
    expect(shown.channels[0]).toHaveLength(0.75 * RATE);
    expect(shown.header.c.frames).toBe(4.8 * RATE);
    const sent = shown.channels;
    const tail = part.source.read(part.source.remaining);
    const independent = api.prepare(guitar, 0, { ...args, live: false });
    expect(shown.header.waves.length).toBeGreaterThan(144);
    expect(shown.header.waves.length).toEqual(independent.waves.length);
    const full = api.render(independent);
    for (const side of [0, 1]) {
      const n = sent[side].length;
      const pcm = (a: Float32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
      expect(pcm(sent[side]).equals(pcm(full[side].subarray(0, n)))).toBe(true);
      expect(pcm(tail[side]).equals(pcm(full[side].subarray(n)))).toBe(true);
    }
    expect(() => pool.continue(gesture, part.cursor)).toThrow('Stale instrument preview');
  });

  it('uses the exact pending repeat when a gesture crosses its message in flight', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    const next = { port: 0, settings: liveSettings(settings(defaults(guitar.instrument)), 121) };
    const predicted = pool.preview(next, true);
    const inFlight = structuredClone(predicted);
    const strike = pool.strike(next, true);
    expect(strike.channels).toBe(predicted.channels);
    expect(strike.channels[0]).toEqual(inFlight.channels[0]);
    expect(strike.source.remaining + inFlight.channels[0].length).toBe(inFlight.header.c.frames);
    expect(() => pool.continue(next, inFlight.channels[0].length)).toThrow();
  });

  it.each([
    'classical-guitar',
    'piano',
    'qanun',
    'violin',
    'tambourine',
  ])('a new excitation on %s matches a fresh solve through the next buffer', async (slug) => {
    const api = await getPlayer(new URL('player/', dir).href);
    const model = program(slug);
    const port = initial(model.instrument);
    const attacks = new Attacks(api, model);
    const knobs = settings(defaults(model.instrument), 0.63);
    const played = attacks.strike({ port, settings: liveSettings(knobs, 1) });
    const next = { port, settings: liveSettings(knobs, 1 + model.instrument.ports.length) };
    const opening = attacks.preview(next, true);
    expect(played.header.c.seed).not.toBe(opening.header.c.seed);
    const wire = ['classical-guitar', 'piano', 'qanun'].includes(slug);
    expect(played.header.waves === opening.header.waves).toBe(wire);
    const actual = attacks.continue(next, opening.channels[0].length);
    const reference = new api.Renderer(api.prepare(model, port, { ...next.settings, live: false }));
    for (const block of [opening.channels, actual.source.read(2125)]) {
      const expected = reference.read(block[0].length);
      for (const side of [0, 1])
        expect(Buffer.from(block[side].buffer).equals(Buffer.from(expected[side].buffer))).toBe(true);
    }
    const changed = attacks.strike({ port, settings: { ...next.settings, velocity: 0.23 } });
    expect(changed.header.waves === opening.header.waves).toBe(false);
    expect(changed.header.c.velocity).toBe(0.23);
  }, 15000);

  it('keeps the shared pressure exact across saturation, short gates and cache boundaries', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const Live = wireRenderer(api);
    const controls: Settings[] = [
      { gain: 2, brightness: 1, velocity: 1 },
      { gate: 0.036 },
      { rotorHz: 3 },
      { tremolo: 0.45 },
      {},
    ];
    for (const control of controls) {
      const voice = api.prepare(guitar, 100, {
        ...liveSettings(settings(defaults(guitar.instrument)), 81),
        seconds: 1.61,
        ...control,
      });
      // A deliberately oversized modal impulse exercises the limiter path.
      if (control.gain)
        for (const wave of voice.waves) for (const [i, x] of wave.levels.entries()) wave.levels[i] = x * 128;
      const a = new Live(voice);
      const b = new Live(voice);
      const ref = api.render(voice);
      const start = a.read(17777);
      const entire = b.read(b.remaining);
      const end = a.read(a.remaining);
      for (const side of [0, 1]) {
        const join = Buffer.concat([Buffer.from(start[side].buffer), Buffer.from(end[side].buffer)]);
        const expected = Buffer.from(ref[side].buffer);
        expect(join.equals(expected)).toBe(true);
        expect(Buffer.from(entire[side].buffer).equals(expected)).toBe(true);
      }
      if (control.gain) expect(ref[0].some((x) => Math.abs(x) > 0.78)).toBe(true);
    }
  }, 30000);

  const args = liveSettings(settings(defaults(guitar.instrument)), 1);
  const first = { port: 0, settings: args };
  it.each([
    { change: 'position', gesture: { ...first, port: 1 } },
    { change: 'velocity', gesture: { port: 0, settings: { ...args, velocity: 0.24 } } },
    { change: 'contact', gesture: { port: 0, settings: { ...args, contact: 0.15 } } },
    { change: 'seed', gesture: { port: 0, settings: liveSettings(args, 2) } },
  ])('invalidates a prepared attack on a change of $change', async ({ gesture }) => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    expect(sameGesture(first, gesture)).toBe(false);
    const peek = pool.preview(first);
    expect(() => pool.continue(gesture, peek.channels[0].length)).toThrow('Stale instrument preview');
    pool.preview(first);
    const attack = pool.strike(gesture);
    expect(() => pool.continue(first, peek.channels[0].length)).toThrow('Stale instrument preview');
    expect(attack.channels).not.toBe(peek.channels);
    expect(attack.header.index).toBe(gesture.port);
    expect(attack.header.c.seed).toBe(gesture.settings.seed);
  });

  it('invalidates a prepared attack after cancellation or a mismatched cursor', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const pool = new Attacks(api, guitar);
    const peek = pool.preview(first);
    pool.cancel();
    expect(() => pool.continue(first, peek.channels[0].length)).toThrow('Stale instrument preview');
    pool.preview(first);
    expect(() => pool.continue(first, peek.channels[0].length - 1)).toThrow('Stale instrument preview');
    expect(pool.strike(first).channels).not.toBe(peek.channels);
  });

  it('evaluates circular fields like the player through order 48, at arbitrary strike angles', async () => {
    const api = await getPlayer(new URL('player/', dir).href);
    const size = 37;
    for (const [angle, modes, n] of [
      [0, 49, 65],
      [1.93, 49, 65],
      [1.93, 24, 129],
      [-1.1, 1, 129],
    ]) {
      const rows = Array.from({ length: modes }, (_, i) =>
        Float32Array.from({ length: n }, (_, j) => Math.sin(i * 0.37 + j * 0.5)),
      );
      const span = { radial: rows, angle } as Span;
      const at = sampleDisc(rows, angle, size, 0.8);
      let worst = 0;
      for (let j = 0; j < size; j++) {
        for (let i = 0; i < size; i++) {
          const x = ((i + 0.5) * 2) / size - 1;
          const y = 1 - ((j + 0.5) * 2) / size;
          const r = Math.hypot(x, y);
          const value = at(i, j);
          if (r > 1) expect(value).toBeNull();
          else {
            const expected = api.radial(span, r, Math.atan2(y, x)) * 0.8;
            worst = Math.max(worst, Math.abs((value ?? Number.NaN) - expected));
          }
        }
      }
      expect(worst).toBeLessThan(1e-10);
    }
  });

  it('keeps all positions on one course and distinguishes stops from alternate strings', () => {
    const g = guitar.instrument;
    expect(grid(g).map((row) => row.keys.length)).toEqual([20, 20, 20, 20, 20, 20]);
    expect(chokeGroup(g, 0)).toBe(chokeGroup(g, 1));
    expect(chokeGroup(g, 0)).not.toBe(chokeGroup(g, 20));
    expect(pageFor(g, 0, 6)).toBe(0);
    expect(pageFor(g, 16, 6)).toBeGreaterThan(8);
    expect(note(-1)).toBe('B-2');
    expect(initial(g)).toBe(0);
  });
});
