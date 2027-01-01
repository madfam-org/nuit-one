import type { Network, Settings, Span, Stroke, Sweep, Voice } from './contract.js';

const airActions = new Set(['jet', 'lip', 'flue', 'single-reed', 'double-reed', 'breath', 'bellows']);
export function usesAir(net: Network) {
  return airActions.has(net.actuator.kind);
}

export interface Gesture {
  airRiseMs: number;
  target: number | null;
  travel: number;
  effort: number;
  contact: number | null;
  stroke: Stroke | 'together';
  hardness: number | null;
  brightness: number;
  expression: number;
  sympathy: number;
  technique: string;
  damping: number;
  calibration: number;
  vibrato: number | null;
  rotor: number;
  oscillatorMix: number | null;
  register: boolean;
  pull: boolean;
  drones: boolean;
  texture: number;
  reference: number;
  pickup: number;
}
export function readAir(air: string | null) {
  const ms = air && /^[1-9][0-9]{0,3}$/.test(air) ? Number(air) : 0;
  return ms <= 2000 && ms % 10 === 0 ? ms : 0;
}

export function defaults(net: Network, air: string | null = null): Gesture {
  // A new instrument or a reset never inherits another instrument's controls.
  return {
    target: null,
    travel: 1000,
    airRiseMs: usesAir(net) ? readAir(air) : 0,
    effort: 0.75,
    contact: null,
    stroke: 'together',
    hardness: null,
    brightness: 0,
    expression: 0.72,
    sympathy: 0.62,
    technique: 'main',
    damping: 0,
    calibration: net.response.ids ? 1 : 0,
    vibrato: null,
    rotor: net.properties.rotor_hz ?? 0,
    oscillatorMix: null,
    register: true,
    pull: false,
    drones: true,
    texture: 1,
    reference: 440,
    pickup: 0.65,
  };
}
export function effortLevels(net: Network) {
  const points = net.response.gestures?.find((g) => g.name === 'main')?.touch;
  return points?.length === 2 ? points : [];
}

export function hasCleanPath(net: Network) {
  return net.origin.slug === 'electric-guitar' && !!net.response.gestures?.some((g) => g.name === 'clean');
}

// Only carry reviewed, relative controls through sign-in. The client also
// checks the actual graph before applying them to the selected position.
export function unique(params: URLSearchParams, key: string) {
  return params.getAll(key).length === 1 ? params.get(key) : null;
}

export function readPercent(params: URLSearchParams, key: 'effort' | 'fit' | 'contact' | 'hardness') {
  const raw = unique(params, key);
  if (!raw || !/^(0|[1-9][0-9]?|100)$/.test(raw)) return null;
  const value = Number(raw);
  if (key === 'contact' && (value < 2 || value > 98)) return null;
  return key === 'effort' && value === 0 ? null : value;
}

export function readTechnique(params: URLSearchParams) {
  const value = unique(params, 'technique');
  return value && ['nail', 'tasto', 'pizzicato', 'mute', 'short'].includes(value) ? value : null;
}

export function hasCourses(net: Network) {
  return net.ports.some(
    (p) =>
      p.sources.length > 1 &&
      p.sources.every((id) => {
        const motion = net.systems[id].motion;
        return motion?.kind === 'wire' && motion.action === 'pluck';
      }),
  );
}

export function readStroke(params: URLSearchParams) {
  const value = unique(params, 'stroke');
  return value === 'forward' || value === 'reverse' ? value : null;
}

export function hasContact(net: Network, index: number) {
  const port = net.ports[index];
  if (!port || port.controls.shake) return false;
  const source = net.systems[port.sources[0]];
  return (
    source.motion?.kind === 'wire' ||
    ['beam', 'kettle', 'open-film', 'metal-shell', 'loaded-skin', 'coupled-heads'].includes(source.law)
  );
}

export function allowsTechnique(net: Network, value: string) {
  if (value === 'pizzicato') return net.family === 'bowed';
  if (value === 'nail' || value === 'tasto') {
    return net.actuator.kind === 'pluck' && net.systems.some((s) => s.motion?.kind === 'wire');
  }
  if (value === 'mute') return !net.actuator.sustain || !!net.response.gestures?.some((g) => g.name === 'mute');
  return value === 'short' && net.actuator.sustain;
}

export function fixedContact(technique?: string) {
  return technique === 'tasto' ? 0.52 : technique === 'nail' ? 0.88 : null;
}

// The natural strike follows each played position. The measured view uses
// the final coordinate after the solver has limited the grip and mallet.
export function naturalContact(net: Network, index: number) {
  const port = net.ports[index];
  const source = net.systems[port.sources[0]];
  const bass = source.node === 'bayan_skin' ? port.controls.bass_radius : null;
  return bass ?? port.controls.radius ?? source.attributes.strike ?? net.actuator.contact;
}

// The primary point already includes grip limits and technique overrides.
// A paired stroke can have a separate radius on the other head.
export function appliedContact(voice: Voice, span: Span) {
  if (
    !hasContact(voice.net, voice.index) ||
    span.kind === 'strand' ||
    voice.net.systems[span.source].colour === 'jingle'
  )
    return null;
  if (span.source === voice.ids[0]) return voice.contact;
  return (span.kind === 'wire' ? fixedContact(voice.c.technique) : null) ?? span.contact;
}

// Pulse share in whole percent. Zero means an isolated saw, not an absent setting.
export function readMix(instrument: string, value: string | null) {
  if (instrument !== 'synthesizer' || !value || !/^(0|[1-9][0-9]?|100)$/.test(value)) return null;
  return Number(value);
}

// The public pitch rod has 61 positions. A missing, repeated or ambiguous
// endpoint leaves a playable fixed note, including after a login redirect.
export function readSweep(instrument: string, params: URLSearchParams, size = 61): Sweep | null {
  if (instrument !== 'theremin' || ['port', 'to', 'sweep'].some((k) => params.getAll(k).length !== 1)) return null;
  const position = (key: string) => {
    const text = params.get(key) ?? '';
    return /^(0|[1-9][0-9]?)$/.test(text) && Number(text) < size ? Number(text) : null;
  };
  const from = position('port');
  const to = position('to');
  const text = params.get('sweep') ?? '';
  if (from === null || to === null || from === to || !/^[1-9][0-9]{2,3}$/.test(text)) return null;
  const ms = Number(text);
  return ms >= 100 && ms <= 2400 ? { to, ms } : null;
}

// Relative to A440. Round only when writing the link.
export function readShift(params: URLSearchParams): number | null {
  if (params.getAll('shift').length !== 1) return null;
  const raw = params.get('shift') ?? '';
  if (!/^-?(?:0|[1-9][0-9]{0,3})(?:\.[0-9]{1,6})?$/.test(raw)) return null;
  const cents = Number(raw);
  return Math.abs(cents) <= 1200 ? cents : null;
}

export function isAerial(net: Network) {
  return (
    net.origin.slug === 'theremin' &&
    net.ports.length === 61 &&
    net.ports.every((p) => net.systems[p.sources[0]]?.law === 'heterodyne' && p.controls.distance_mm > 0)
  );
}

export function hasLowReeds(net: Network) {
  return net.origin.slug === 'reed-organ' && net.systems.some((s) => s.colour === 'low' && s.law === 'free-reed');
}

export function linkedGesture(net: Network, params: URLSearchParams, port = 0): Gesture {
  const gesture = defaults(net, unique(params, 'air'));
  const shift = readShift(params);
  if (shift !== null) gesture.reference = 440 * 2 ** (shift / 1200);
  const sweep = isAerial(net) && readSweep(net.origin.slug, params, net.ports.length);
  if (sweep) {
    gesture.target = sweep.to;
    gesture.travel = sweep.ms;
  }
  const effort = readPercent(params, 'effort');
  if (effort !== null) gesture.effort = effort / 100;
  const fit = readPercent(params, 'fit');
  if (net.response.ids?.length && fit !== null) gesture.calibration = fit / 100;
  const hardness = readPercent(params, 'hardness');
  if (net.family !== 'electronic' && hardness !== null) gesture.hardness = hardness / 100;
  if (hasLowReeds(net) && unique(params, 'register') === 'main') gesture.register = false;
  const mix = readMix(net.origin.slug, unique(params, 'mix'));
  if (mix !== null) gesture.oscillatorMix = mix / 100;
  if (hasCleanPath(net) && unique(params, 'signal') === 'clean') gesture.technique = 'clean';
  const stroke = readStroke(params);
  if (stroke && hasCourses(net)) gesture.stroke = stroke;
  const technique = readTechnique(params);
  if (gesture.technique === 'main' && technique && allowsTechnique(net, technique)) gesture.technique = technique;
  if (hasContact(net, port)) {
    const contact = readPercent(params, 'contact');
    if (contact !== null && fixedContact(gesture.technique) === null) gesture.contact = contact / 100;
  }
  return gesture;
}

export function shareResponse(params: URLSearchParams, voice?: Voice) {
  for (const field of [
    'signal',
    'effort',
    'hardness',
    'mix',
    'register',
    'to',
    'sweep',
    'shift',
    'fit',
    'contact',
    'technique',
    'stroke',
  ]) {
    params.delete(field);
  }
  if (!voice) return;
  if (hasCleanPath(voice.net) && voice.c.technique === 'clean') params.set('signal', 'clean');
  const effort = Math.round(voice.c.velocity * 100);
  if (effort >= 1 && effort <= 100) params.set('effort', String(effort));
  const fit = Math.round(voice.c.calibration * 100);
  if (voice.net.response.ids?.length && fit < 100) params.set('fit', String(fit));
  const technique = voice.c.technique;
  const hardness = technique === 'nail' ? 0.89 : voice.net.actuator.hardness;
  if (voice.net.family !== 'electronic' && voice.c.hardness !== hardness) {
    params.set('hardness', String(Math.round(voice.c.hardness * 100)));
  }
  if (technique && allowsTechnique(voice.net, technique)) params.set('technique', technique);
  if (hasContact(voice.net, voice.index)) {
    // Keep an unspecified point implicit so the next key gets its own
    // prescribed strike. Tasto and nail override any previous control.
    const point = fixedContact(technique) ?? voice.c.contact;
    if (point != null) params.set('contact', String(Math.round(point * 100)));
  }
  if (voice.c.stroke && hasCourses(voice.net)) params.set('stroke', voice.c.stroke);
  const sweep = voice.c.phrase?.field;
  if (sweep && isAerial(voice.net)) {
    params.set('to', String(sweep.to));
    params.set('sweep', String(sweep.ms));
  }
  const shift = Number(voice.c.tune.toFixed(6));
  if (shift) params.set('shift', String(shift));
  if (voice.net.origin.slug === 'synthesizer') {
    params.set('mix', String(Math.round((voice.c.oscillatorMix ?? 0.5) * 100)));
  }
  if (hasLowReeds(voice.net) && voice.c.register === false) params.set('register', 'main');
}

export function settings(g: Gesture, velocity = g.effort, from?: number): Settings {
  return {
    velocity,
    ...(g.target !== null && g.target !== from ? { sweep: { to: g.target, ms: g.travel } } : {}),
    ...(g.airRiseMs > 0 ? { airRiseMs: g.airRiseMs } : {}),
    ...(g.hardness === null ? {} : { hardness: g.hardness }),
    brightness: g.brightness,
    expression: g.expression,
    sympathy: g.sympathy,
    technique: g.technique,
    damping: g.damping,
    calibration: g.calibration,
    rotorHz: g.rotor,
    register: g.register,
    pull: g.pull,
    drones: g.drones,
    texture: g.texture,
    cents: 1200 * Math.log2(g.reference / 440),
    pickup: g.pickup,
    ...(g.stroke !== 'together' ? { stroke: g.stroke } : {}),
    ...(g.contact === null ? {} : { contact: g.contact }),
    ...(g.oscillatorMix === null ? {} : { oscillatorMix: g.oscillatorMix }),
    ...(g.vibrato === null ? {} : { vibrato: g.vibrato }),
  };
}
