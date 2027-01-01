/** Public performance programs from the sound commons. See scripts/import-instruments.py. */
export interface Names {
  en: string;
  es: string;
}
export type Numeric = Record<string, number>;
export interface Instrument {
  slug: string;
  rank: number | null;
  family: string;
  action: string;
  name: Names;
  ports: number;
  elements: number;
  assembly: string;
  sha256: string;
  source: string;
  bytes: number;
  observations: number;
  calibration: 'direct' | 'components' | 'related' | 'model';
}
export interface Catalogue {
  revision: string;
  player_revision: string;
  upstream: string;
  compiler: string;
  instruments: Instrument[];
}
export interface Port {
  label: Names;
  node: string;
  also: string[];
  sources: number[];
  note: number;
  controls: Numeric;
}
export interface Element {
  node: string;
  note: number;
  hz: number;
  colour: string;
  attributes: Numeric;
  pan: number;
  motion?: { kind: string; action?: string };
  law: string;
  modes: number[][];
}
export interface Network {
  origin: {
    slug: string;
    repository: string;
    commit: string;
    status: 'unmeasured';
    licences: string[];
    model: string;
    twin: string;
  };
  actuator: { kind: string; contact: number; hardness: number; sustain: boolean; duration_ms: number };
  family: string;
  ports: Port[];
  systems: Element[];
  response: { ids?: string[]; gestures?: { name: string; touch?: number[] }[]; relation?: string };
  radiation: number[][];
  structure?: unknown;
  properties: Numeric;
}
export interface Program {
  instrument: Network;
  reference_hz: number;
}
export interface Wave {
  source: number;
  hz: number;
  levels: Float64Array;
  delay: number;
  role: string;
  harmonic: number;
  peak: number;
  life: number;
  attack: number;
  sustained: boolean;
  displacement: number;
}
export interface Sweep {
  to: number;
  ms: number;
}
export interface Hand extends Sweep {
  from: number;
  fromMm: number;
  toMm: number;
  progress: number;
  distanceMm: number;
  hz: number;
}
export type Stroke = 'forward' | 'reverse';
export interface Controls {
  stroke?: Stroke;
  rate: number;
  frames: number;
  seconds: number;
  velocity: number;
  hardness: number;
  tune: number;
  technique?: string;
  contact?: number | null;
  oscillatorMix?: number | null;
  register?: boolean;
  release: number;
  sustain: boolean;
  end: number;
  airRise?: number;
  reservoir?: boolean;
  tremolo: number;
  rotor: number;
  phrase: { field?: Sweep } | null;
  seed: number;
  limit: number;
  expression: number;
  calibration: number;
}
export interface Band {
  normal: number;
  b: number;
  c: number;
  levels: Float64Array;
  seed: number;
  index: number;
}
export interface Voice {
  balanced?: boolean;
  fitApplied?: boolean;
  crossings?: { source: number; point: number[]; seconds: number }[];
  net: Network;
  system: Element;
  port: Port;
  index: number;
  ids: number[];
  kind: string;
  contact: number;
  f0: number;
  c: Controls;
  waves: Wave[];
  available: number;
  fit?: unknown;
  times: number[];
  frequencies: number[];
  texture: Band[];
}
export type Projection = Omit<Voice, 'net' | 'system' | 'port' | 'fit' | 'texture'>;
export interface Span {
  source: number;
  kind: 'wire' | 'bar' | 'reed' | 'bore' | 'cavity' | 'shell' | 'head' | 'strand' | 'ray' | 'voltage';
  quantity: 'displacement' | 'pressure' | 'voltage';
  mm: number;
  part: string;
  points: Float32Array;
  contact: number;
  angle: number;
  hz: number;
  modes: number;
  scale: number;
  rotation?: Float32Array;
  lateral?: Float32Array;
  radial?: Float32Array[];
  profile?: number[][];
}
export interface Board {
  points: Float32Array;
  surface: {
    node: string;
    rows: number;
    columns: number;
    solid: number[];
    x_mm: number[];
    y_mm: number[];
    order: number[];
  };
  scale: number;
}
export interface Pitch {
  hz: number;
  midi: number;
  note: number;
  hue: number;
  deviation: number;
  periodMs: number;
}
export interface Field {
  sweep?: Hand;
  frame: number;
  time: number;
  span: Span[];
  board: Board | null;
  levels: Float32Array;
  colours: Pitch[];
  energy: number;
}
export interface Trace {
  mean: Float32Array;
  high: Float32Array;
  low: Float32Array;
  valid: Uint8Array;
  count: number;
  peak: number;
  rms: number;
}
export interface Reader {
  read(n: number): Channels;
  readonly remaining: number;
}
export interface Filter {
  band: Band;
  pl: number;
  pr: number;
  r: number;
  u: number;
  v: number;
  x: number;
  y: number;
}
export interface NativeReader extends Reader {
  voice: Voice;
  generated: number;
  interval: number;
  left: Float64Array;
  right: Float64Array;
  noise: Filter[];
  block(): void;
}
export type Block = Float32Array<ArrayBuffer>;
export type Channels = [Block, Block];
export type Settings = Record<string, number | string | boolean | Sweep> & { sweep?: Sweep };
export interface Player {
  prepare(program: Program, port: number, settings: Settings): Voice;
  contactPoint(
    net: Network,
    system: Element,
    port: Port,
    controls: Pick<Controls, 'hardness' | 'velocity' | 'technique' | 'contact'>,
  ): number;
  noiseBands(frequencies: number[], rate: number, limit: number, count: number, seed: number): Band[];
  sweepAt(v: Voice, seconds: number): Hand | null;
  observer(v: Voice): (seconds: number) => Field;
  pitchColour(hz: number, origin?: number): Pitch;
  radial(view: Span, x: number, angle: number): number;
  trace(samples: Float32Array, centre: number, width: number, pixels: number): Trace;
  Renderer: new (voice: Voice) => NativeReader;
  safety(level: number): number;
  render(voice: Voice): Channels;
  wav(channels: Channels, rate: number): Uint8Array<ArrayBuffer>;
  phase(w: Wave, t: number, c: Controls): number;
  frequency(w: Wave, t: number, c: Controls): number;
}
export interface RequestNote {
  id: number;
  slot: number;
  next: Settings;
  busy: boolean;
  port: number;
  settings: Settings;
  /** A matching preview is already scheduled on the audio context. */
  primedFrames?: number;
}
export type AudioRequest =
  | {
      type: 'load';
      program: Program;
      root: string;
      preview: Pick<RequestNote, 'port' | 'settings'>;
      more: Pick<RequestNote, 'port' | 'settings'>[];
    }
  | ({ type: 'play' } & RequestNote)
  | { type: 'cancel'; id: number }
  | { type: 'stop' };
export type AudioResult =
  | { type: 'ready'; slot: number; after: number; header: Projection; channels: Channels }
  | { type: 'fault'; message: string; id: number }
  | { type: 'chunk'; id: number; start: number; channels: Channels; header?: Projection };
