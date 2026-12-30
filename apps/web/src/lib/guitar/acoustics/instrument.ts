/** Binding from the stage's actual string endpoints to SI mechanics. No audio assets. */
import { harmonicPartial, indexTwin, isTwinData, type TwinData, type Vec3 } from '@nuit-one/stage';
import inputs from './inputs.json';

export { inputs };
export const finger = inputs.studies['finger-pluck'];
export const bridge = inputs.studies['bridge-pluck'];
export const baseSetup = {
  referenceHz: 440,
  depthMm: inputs.shape.depth_mm,
  plateMm: inputs.shape.top_mm,
  holeMm: inputs.shape.port_diameter_mm,
  fanPercent: 100,
  bridgePercent: 100,
};
export type Setup = typeof baseSetup;
export const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi && Number.isFinite(v);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export interface Stop {
  fret: number;
  midi: number;
  /** Length from the twin's resting crossing to the saddle (as in Vibes). */
  spanMm: number;
  /** Signed height of the saddle above the stopped centre line, in metres along the normal. */
  drop: number;
  /** Length in metres after pressing to the top of the fret. */
  length: number;
  tension: number;
  fundamental: number;
  stiffness: number;
  /** Distance along the speaking string from the bridge, and gap to the next crown. */
  wire: { fraction: number; clearance: number } | null;
  /** Natural harmonic for a light touch here. 1 means no low-order node. */
  touch: number;
}

export interface Course {
  number: number;
  id: string;
  diameterMm: number;
  kgPerM: number;
  axial: number;
  stops: Stop[];
  /** Force on the bridge in the two string polarisations. Translation, then moment / arm. */
  normal: [number, number];
  across: [number, number];
}

export interface Instrument {
  setup: Setup;
  courses: Course[];
}

export function validSetup(s: Setup): boolean {
  return (
    !!s &&
    within(s.referenceHz, 400, 480) &&
    within(s.depthMm, 78, 118) &&
    within(s.plateMm, 2.2, 3.3) &&
    within(s.holeMm, 74, 96) &&
    within(s.fanPercent, 70, 130) &&
    within(s.bridgePercent, 75, 125)
  );
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const fail = (): never => {
  throw new Error('The guitar geometry and sound graphs do not match.');
};

/** SHA-256 over the original bytes, before JSON parsing. Used by the web and portable players. */
export async function readGuitar(bytes: ArrayBuffer): Promise<TwinData> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
  if (hex !== inputs.geometry.twin_sha256) fail();
  const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
  if (!isTwinData(data)) return fail();
  return data;
}

/**
 * Equivalent material properties, not an assertion about a particular set.
 * Plain nylon above, wound bass below. The windings add mass much more than
 * bending stiffness. E_b is an effective flexural modulus, not tensile E.
 */
const materials = [
  // kg/m³, E_b (GPa), effective axial E (GPa)
  [1000, 9, 3.4],
  [1000, 7.5, 3.1],
  [1000, 5.4, 2.8],
  [4200, 2.6, 2.4],
  [5600, 1.25, 2.0],
  [5900, 0.77, 1.85],
];

export function partial(stop: Stop, n: number): number {
  return n * stop.fundamental * Math.sqrt((1 + stop.stiffness * n * n) / (1 + stop.stiffness));
}

export function buildInstrument(twin: TwinData, setup: Setup = baseSetup): Instrument {
  const g = inputs.geometry;
  if (
    !validSetup(setup) ||
    twin.slug !== g.slug ||
    twin.preset !== g.preset ||
    twin.units !== 'mm' ||
    twin.status !== g.status ||
    twin.model.sha256 !== g.model_sha256
  )
    return fail();
  const members = new Map(twin.nodes.map((node) => [node.name, node.source]));
  if (members.size !== 54 || twin.nodes.length !== 54) return fail();
  for (const name of Object.keys(inputs.shape.volumes_mm3)) {
    const part = members.get(name);
    const kind = name.startsWith('brace_') ? 'brace' : name === 'back' || name === 'soundboard' ? 'plate' : name;
    if (part?.type !== 'cartridge' || part.slug !== `guitar-${kind}`) return fail();
  }
  const index = indexTwin(twin);
  if (index.strings.length !== 6 || index.frets.length !== 19) return fail();
  const strings = materials.map((_, i) => index.string(`neck/string_${i + 1}`) ?? fail());
  // The comparison taps are midway between the two outside strings on either side.
  const y = (i: number) => strings[i].saddle[1];
  const arm = (y(0) + y(1) - y(4) - y(5)) / 4;
  if (!within(arm, 12, 40) || Math.abs(arm - inputs.shape.bridge_arm_mm) > 0.001) return fail();
  const courses = strings.map<Course>((s, i) => {
    const id = s.playable.id;
    const hardware = inputs.strings[id as keyof typeof inputs.strings];
    const midi = s.playable.sound?.open_note;
    if (
      !hardware ||
      !Number.isInteger(midi) ||
      midi === undefined ||
      s.playable.node !== id ||
      s.fretById.size !== 19 ||
      Math.abs(s.length - hardware.length_mm) > 0.0006 ||
      Math.abs(s.saddle[0] - inputs.shape.bridge_x_mm) > 0.001 ||
      members.get(id)?.type !== 'standard'
    )
      return fail();
    const [density, bending, stretch] = materials[i];
    const d = hardware.diameter_mm / 1000;
    const area = (Math.PI * d * d) / 4;
    const kgPerM = area * density;
    const axial = area * stretch * 1e9;
    const ei = ((Math.PI * d ** 4) / 64) * bending * 1e9;
    const openHz = setup.referenceHz * 2 ** ((midi - 69) / 12);
    const length0 = s.length / 1000;
    const tension0 = (2 * length0 * openHz) ** 2 * kgPerM - ei * (Math.PI / length0) ** 2;
    const stops: Stop[] = [];
    for (let fret = 0; fret <= 19; fret++) {
      const ref = `fret_${fret}`;
      const crossing = fret ? (s.fretById.get(ref) ?? fail()) : null;
      const point = crossing?.point ?? s.nut;
      const spanMm = distance(s.saddle, point);
      let stop = point;
      if (crossing) {
        const wire = index.fret(`fingerboard/${ref}`) ?? fail();
        if (
          crossing.index !== fret ||
          crossing.note !== midi + fret ||
          Math.abs(wire.contact.origin[0] - point[0]) > 0.001 ||
          Math.abs(s.length - crossing.distance - spanMm) > 0.001
        )
          return fail();
        // Point is the resting string, NOT the fret crown. Press one radius above the crown.
        stop = [point[0], point[1], wire.contact.origin[2] + inputs.neck.crown_mm + d * 500];
      }
      let wire: Stop['wire'] = null;
      if (fret < index.frets.length) {
        const next = index.fret(`fingerboard/fret_${fret + 1}`) ?? fail();
        const xyz = next.contact.origin;
        const fraction = (s.saddle[0] - xyz[0]) / (s.saddle[0] - stop[0]);
        const centerZ = s.saddle[2] + fraction * (stop[2] - s.saddle[2]);
        const top = xyz[2] + inputs.neck.crown_mm + d * 500;
        const clearance = (centerZ - top) / (1000 * s.playable.contact.normal[2]);
        if (!within(fraction, 0, 1) || !within(clearance, 0.00001, 0.005)) return fail();
        wire = { fraction, clearance };
      }
      const length = distance(s.saddle, stop) / 1000;
      const extension = Math.max(0, distance(s.nut, stop) / 1000 + length - length0);
      const tension = tension0 + (axial * extension) / length0;
      const stiffness = (ei * (Math.PI / length) ** 2) / tension;
      const fundamental = Math.sqrt((tension * (1 + stiffness)) / kgPerM) / (2 * length);
      if (
        !within(length, 0.18, 0.68) ||
        !within(tension, 28, 110) ||
        !within(fundamental, 60, 1170) ||
        !(spanMm < (stops[fret - 1]?.spanMm ?? Infinity))
      )
        return fail();
      stops.push({
        fret,
        midi: midi + fret,
        spanMm,
        drop: (s.saddle[2] - stop[2]) / (1000 * s.playable.contact.normal[2]),
        length,
        tension,
        stiffness,
        fundamental,
        wire,
        touch: crossing ? harmonicPartial(crossing.distance / s.length) : 1,
      });
    }
    const normal = s.playable.contact.normal;
    const leverage = (v: Vec3): [number, number] => [v[2], (s.saddle[1] * v[2] - s.saddle[2] * v[1]) / arm];
    // The lateral force rocks a compliant saddle. A fraction reaches the plate.
    const lateral = leverage(s.across);
    return {
      id,
      number: i + 1,
      diameterMm: hardware.diameter_mm,
      kgPerM,
      axial,
      stops,
      normal: leverage(normal),
      across: [lateral[0], lateral[1] * 0.52],
    };
  });
  return { setup: { ...setup }, courses };
}
