import type { Network, Settings } from './contract.js';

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
  // Vibes sends the supply time only. Leave tuning, effort and technique
  // under the player's control. Ignore malformed links or another action.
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
