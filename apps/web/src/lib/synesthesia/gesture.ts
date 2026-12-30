import type { Network, Settings, Voice } from './contract.js';

const airActions = new Set(['jet', 'lip', 'flue', 'single-reed', 'double-reed', 'breath', 'bellows']);
export function usesAir(net: Network) {
  return airActions.has(net.actuator.kind);
}

export interface Gesture {
  airRiseMs: number;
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
  if (!['electric-guitar', 'bassoon', 'harmonica', 'saxophone', 'synthesizer', 'reed-organ'].includes(instrument))
    return null;
  return value && /^([1-9][0-9]?|100)$/.test(value) ? Number(value) : null;
}

// Pulse share in whole percent. Zero means an isolated saw, not an absent setting.
export function readMix(instrument: string, value: string | null) {
  if (instrument !== 'synthesizer' || !value || !/^(0|[1-9][0-9]?|100)$/.test(value)) return null;
  return Number(value);
}

export function hasLowReeds(net: Network) {
  return net.origin.slug === 'reed-organ' && net.systems.some((s) => s.colour === 'low' && s.law === 'free-reed');
}

function carriesEffort(net: Network) {
  return !!effortLevels(net).length || net.origin.slug === 'synthesizer' || hasLowReeds(net);
}

export function linkedGesture(net: Network, params: URLSearchParams): Gesture {
  const gesture = defaults(net, params.get('air'));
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
  if (!voice) return;
  if (hasCleanPath(voice.net) && voice.c.technique === 'clean') params.set('signal', 'clean');
  if (carriesEffort(voice.net)) {
    const value = String(Math.round(voice.c.velocity * 100));
    if (readEffort(voice.net.origin.slug, value)) params.set('effort', value);
  }
  if (voice.net.origin.slug === 'synthesizer') {
    params.set('mix', String(Math.round((voice.c.oscillatorMix ?? 0.5) * 100)));
  }
  if (hasLowReeds(voice.net) && voice.c.register === false) params.set('register', 'main');
}

export function settings(g: Gesture, velocity = g.effort): Settings {
  return {
    velocity,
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
