import type { Network, Settings } from './contract.js';

export interface Gesture {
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
export function defaults(net: Network): Gesture {
  return {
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
