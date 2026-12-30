import type { Network, Settings, Sweep, Voice } from './contract.js';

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
  hardness: number;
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
    hardness: net.actuator.hardness,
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
export function readEffort(instrument: string, value: string | null) {
  if (
    !['electric-guitar', 'bassoon', 'harmonica', 'saxophone', 'synthesizer', 'reed-organ', 'theremin'].includes(
      instrument,
    )
  )
    return null;
  return value && /^([1-9][0-9]?|100)$/.test(value) ? Number(value) : null;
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

// Only the pitch antenna shares its retuning, in cents relative to A440.
export function readShift(instrument: string, params: URLSearchParams): number | null {
  if (instrument !== 'theremin' || params.getAll('shift').length !== 1) return null;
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

function carriesEffort(net: Network) {
  return !!effortLevels(net).length || net.origin.slug === 'synthesizer' || hasLowReeds(net) || isAerial(net);
}

export function linkedGesture(net: Network, params: URLSearchParams): Gesture {
  const gesture = defaults(net, params.get('air'));
  const shift = readShift(net.origin.slug, params);
  if (shift !== null && isAerial(net)) gesture.reference = 440 * 2 ** (shift / 1200);
  const sweep = isAerial(net) && readSweep(net.origin.slug, params, net.ports.length);
  if (sweep) {
    gesture.target = sweep.to;
    gesture.travel = sweep.ms;
  }
  const effort = readEffort(net.origin.slug, params.get('effort'));
  if (effort && carriesEffort(net)) gesture.effort = effort / 100;
  if (hasLowReeds(net) && params.get('register') === 'main') gesture.register = false;
  const mix = readMix(net.origin.slug, params.get('mix'));
  if (mix !== null) gesture.oscillatorMix = mix / 100;
  if (hasCleanPath(net) && params.get('signal') === 'clean') gesture.technique = 'clean';
  return gesture;
}

export function shareResponse(params: URLSearchParams, voice?: Voice) {
  params.delete('signal');
  params.delete('effort');
  params.delete('mix');
  params.delete('register');
  params.delete('to');
  params.delete('sweep');
  params.delete('shift');
  if (!voice) return;
  if (hasCleanPath(voice.net) && voice.c.technique === 'clean') params.set('signal', 'clean');
  if (carriesEffort(voice.net)) {
    const value = String(Math.round(voice.c.velocity * 100));
    if (readEffort(voice.net.origin.slug, value)) params.set('effort', value);
  }
  const sweep = voice.c.phrase?.field;
  if (sweep && isAerial(voice.net)) {
    params.set('to', String(sweep.to));
    params.set('sweep', String(sweep.ms));
  }
  if (isAerial(voice.net)) {
    const shift = Number(voice.c.tune.toFixed(6));
    if (shift) params.set('shift', String(shift));
  }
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
    hardness: g.hardness,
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
    ...(g.contact === null ? {} : { contact: g.contact }),
    ...(g.oscillatorMix === null ? {} : { oscillatorMix: g.oscillatorMix }),
    ...(g.vibrato === null ? {} : { vibrato: g.vibrato }),
  };
}
