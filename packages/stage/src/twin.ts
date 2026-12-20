/**
 * The data file of a twin pack, contract `instrument.twin.v1`, as the stage reads it.
 *
 * A twin pack is an instrument built from cartridges of the hyperobjects commons: a model whose parts
 * have names, and this file, which says where every string and fret is, in millimetres, in the frame
 * of the model's nodes. The stage never computes geometry: for «string 3, fret 5» it reads a point.
 *
 * The contract and its schema belong to the keystone (`hyperobjects-spec`, `docs/TWIN_PACKS.md`).
 * These types cover what the stage uses, and `isTwinData` is a guard for that much, not the schema:
 * the committed packs are checked against the schema by `scripts/check-twin-packs.py`.
 */

export const TWIN_CONTRACT = 'instrument.twin.v1' as const;

/** A point or a direction in the twin's frame: x along the neck from the nut, z up from the board. */
export type Vec3 = readonly [number, number, number];

export interface TwinFret {
  /** The id of the fret playable. */
  readonly fret: string;
  /** 1 is the fret nearest the nut. */
  readonly index: number;
  /** The MIDI note of this string stopped here. */
  readonly note: number;
  /** Millimetres from the string's nut end, along the string. */
  readonly distance: number;
  /** Where the string crosses the fret, with the string at rest. */
  readonly point: Vec3;
}

export interface TwinPlayable {
  readonly id: string;
  /** The assembly's component that declares it. Absent in a twin of one cartridge. */
  readonly component?: string;
  /** The node of the model that is played: what to light, move or vibrate. */
  readonly node: string;
  readonly role: string;
  readonly label?: { readonly en?: string; readonly es?: string };
  readonly sound?: { readonly open_note?: number; readonly note?: number };
  readonly contact: { readonly origin: Vec3; readonly normal: Vec3 };
  /** Strings only: where the vibrating length ends. `contact.origin` is where it starts. */
  readonly saddle?: Vec3;
  /** Strings only: every fret of the twin, nearest the nut first. */
  readonly frets?: readonly TwinFret[];
}

export interface TwinNode {
  readonly name: string;
  readonly source:
    | { readonly type: 'cartridge'; readonly slug: string; readonly part: string }
    | { readonly type: 'standard'; readonly key: string }
    | { readonly type: 'external'; readonly name: string };
}

export interface TwinData {
  readonly contract: typeof TWIN_CONTRACT;
  readonly slug: string;
  readonly preset: string;
  readonly units: 'mm';
  readonly status: 'unmeasured' | 'measured';
  readonly model: { readonly file: string; readonly sha256: string };
  readonly nodes: readonly TwinNode[];
  readonly playables: readonly TwinPlayable[];
}

function isVec3(value: unknown): value is Vec3 {
  return Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === 'number' && Number.isFinite(n));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPlayable(value: unknown): value is TwinPlayable {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || typeof value.node !== 'string' || typeof value.role !== 'string') return false;
  if (!isRecord(value.contact) || !isVec3(value.contact.origin) || !isVec3(value.contact.normal)) return false;
  if (value.saddle !== undefined && !isVec3(value.saddle)) return false;
  if (value.frets === undefined) return true;
  return (
    Array.isArray(value.frets) &&
    value.frets.every(
      (f) =>
        isRecord(f) &&
        typeof f.fret === 'string' &&
        typeof f.index === 'number' &&
        typeof f.distance === 'number' &&
        isVec3(f.point),
    )
  );
}

/** True when `value` has the parts of a twin's data file that the stage reads. */
export function isTwinData(value: unknown): value is TwinData {
  if (!isRecord(value)) return false;
  if (value.contract !== TWIN_CONTRACT || value.units !== 'mm') return false;
  if (typeof value.slug !== 'string' || typeof value.preset !== 'string') return false;
  if (!isRecord(value.model) || typeof value.model.file !== 'string' || typeof value.model.sha256 !== 'string') {
    return false;
  }
  if (!Array.isArray(value.nodes) || !value.nodes.every((n) => isRecord(n) && typeof n.name === 'string')) return false;
  return Array.isArray(value.playables) && value.playables.every(isPlayable);
}

/** A string of the twin, with what the stage needs to place a note on it and to move it. */
export interface TwinString {
  readonly playable: TwinPlayable;
  /** The nut end of the vibrating length. */
  readonly nut: Vec3;
  readonly saddle: Vec3;
  /** Millimetres from the nut end to the saddle. */
  readonly length: number;
  /** Unit vector from the nut end to the saddle. */
  readonly along: Vec3;
  /** Unit vector across the string and along the board: the way the string is drawn moving. */
  readonly across: Vec3;
  readonly fretById: ReadonlyMap<string, TwinFret>;
}

export interface TwinIndex {
  readonly twin: TwinData;
  /** Strings in the order the twin lists them. */
  readonly strings: readonly TwinString[];
  /** Fret playables in the order the twin lists them. */
  readonly frets: readonly TwinPlayable[];
  /** A string by `id` or `component/id`. Undefined when no string, or more than one, has that name. */
  string(ref: string): TwinString | undefined;
  /** A fret playable by `id` or `component/id`. */
  fret(ref: string): TwinPlayable | undefined;
}

function subtract(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function scaled(v: Vec3, k: number): Vec3 {
  return [v[0] * k, v[1] * k, v[2] * k];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function describeString(playable: TwinPlayable): TwinString | null {
  if (!playable.saddle) return null;
  const nut = playable.contact.origin;
  const span = subtract(playable.saddle, nut);
  const length = norm(span);
  if (!(length > 0)) return null;
  const along = scaled(span, 1 / length);
  // Across the string, in the plane of the board: the contact's normal points away from the board.
  const side = cross(playable.contact.normal, along);
  const sideLength = norm(side);
  if (!(sideLength > 0)) return null;
  const fretById = new Map<string, TwinFret>();
  for (const fret of playable.frets ?? []) fretById.set(fret.fret, fret);
  return {
    playable,
    nut,
    saddle: playable.saddle,
    length,
    along,
    across: scaled(side, 1 / sideLength),
    fretById,
  };
}

/** Finds the one playable a reference names: `id`, or `component/id` where the id alone is not unique. */
function resolve<T>(items: readonly T[], playableOf: (item: T) => TwinPlayable, ref: string): T | undefined {
  const cut = ref.lastIndexOf('/');
  const component = cut === -1 ? null : ref.slice(0, cut);
  const id = cut === -1 ? ref : ref.slice(cut + 1);
  const hits = items.filter((item) => {
    const playable = playableOf(item);
    return playable.id === id && (component === null || playable.component === component);
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** Indexes a twin's strings and frets by the names a part uses for them. */
export function indexTwin(twin: TwinData): TwinIndex {
  const strings: TwinString[] = [];
  const frets: TwinPlayable[] = [];
  for (const playable of twin.playables) {
    if (playable.role === 'string') {
      const described = describeString(playable);
      if (described) strings.push(described);
    } else if (playable.role === 'fret') {
      frets.push(playable);
    }
  }
  return {
    twin,
    strings,
    frets,
    string: (ref) => resolve(strings, (s) => s.playable, ref),
    fret: (ref) => resolve(frets, (f) => f, ref),
  };
}
