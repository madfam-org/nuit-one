/**
 * Where the camera stands, as a pure function of the twin and the part: the player's own view.
 *
 * A right-handed player looks down over the bass side of the neck: the nut is to the left, the
 * lowest string is nearest and so lowest in the picture, the highest string is at the top. It is the
 * flat highway's layout, seen at an angle.
 */

import type { PlacedEvents } from './placement.js';
import type { TwinIndex, Vec3 } from './twin.js';

/** Millimetres of headstock shown to the left of the nut. */
const BEFORE_NUT_MM = 34;
/** Frets shown beyond the highest fret the part uses. */
const FRET_MARGIN = 2;
const MIN_FRETS_SHOWN = 7;

export interface NeckSpan {
  /** Millimetres along the neck, from the nut: the left and right edges of what is shown. */
  readonly from: number;
  readonly to: number;
  /** Half the width of what is shown across the neck. */
  readonly halfWidth: number;
  /** The height of the strings over the twin's origin, where the camera looks. */
  readonly height: number;
}

/** The stretch of neck a part needs: from just behind the nut to a little past its highest fret. */
export function neckSpan(twin: TwinIndex, placed: PlacedEvents): NeckSpan {
  let highest = 0;
  for (const placement of placed.placed) highest = Math.max(highest, placement.fret?.index ?? 0);
  const wanted = Math.max(MIN_FRETS_SHOWN, highest + FRET_MARGIN);

  let to = 0;
  let halfWidth = 0;
  let height = 0;
  for (const string of twin.strings) {
    const frets = string.playable.frets ?? [];
    const last = frets[Math.min(wanted, frets.length) - 1];
    // A fretless string, or one with fewer frets than wanted, is shown to its far fret or its middle.
    const reach = last ? last.point : ([string.saddle[0] / 2, string.saddle[1], string.saddle[2]] as const);
    to = Math.max(to, reach[0]);
    halfWidth = Math.max(halfWidth, Math.abs(reach[1]), Math.abs(string.nut[1]));
    height = Math.max(height, string.nut[2]);
  }
  return { from: -BEFORE_NUT_MM, to: Math.max(to, 1), halfWidth: halfWidth + 8, height };
}

export interface Framing {
  /** In the twin's frame, millimetres. */
  readonly position: Vec3;
  readonly target: Vec3;
  /** The camera's vertical field of view. */
  readonly fovDegrees: number;
  readonly near: number;
  readonly far: number;
}

export interface FramingOptions {
  /** Width over height of the drawing surface. */
  readonly aspect: number;
  readonly fovDegrees?: number;
  /** How far above the plane of the board the camera stands: 90 looks straight down. */
  readonly elevationDegrees?: number;
}

const RADIANS = Math.PI / 180;
/** The neck takes this share of the picture's width, and at most this share of its height. */
const WIDTH_FILL = 0.94;
const HEIGHT_FILL = 0.7;

/** A camera that shows the whole span, standing on the bass side of the neck. */
export function frameNeck(span: NeckSpan, options: FramingOptions): Framing {
  const fovDegrees = options.fovDegrees ?? 24;
  const elevation = (options.elevationDegrees ?? 58) * RADIANS;
  const aspect = Number.isFinite(options.aspect) && options.aspect > 0 ? options.aspect : 1;
  const halfVertical = Math.tan((fovDegrees * RADIANS) / 2);

  const length = span.to - span.from;
  const forWidth = length / WIDTH_FILL / (2 * aspect * halfVertical);
  const forHeight = (2 * span.halfWidth * Math.sin(elevation)) / HEIGHT_FILL / (2 * halfVertical);
  const distance = Math.max(forWidth, forHeight);

  const target: Vec3 = [(span.from + span.to) / 2, 0, span.height];
  return {
    position: [target[0], -distance * Math.cos(elevation), target[2] + distance * Math.sin(elevation)],
    target,
    fovDegrees,
    near: Math.max(1, distance / 50),
    far: distance * 6,
  };
}

export type StageView = 'neck' | 'guitar' | 'braces' | 'back';

/** Frame the eight corners of the actual visible members, in the millimetre
 * frame. The underside is a rotation around the neck axis, not a mirror. */
export function frameAssembly(low: Vec3, high: Vec3, aspect: number, tilt: number, underside: boolean): Framing {
  const angle = Math.min(78, Math.max(2, Number.isFinite(tilt) ? tilt : 24)) * RADIANS;
  const s = Math.sin(angle),
    c = Math.cos(angle) * (underside ? -1 : 1);
  const fovDegrees = 20;
  const tangent = Math.tan((fovDegrees * RADIANS) / 2);
  const target: Vec3 = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2];
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  let distance = 1;
  for (const y of [low[1] - target[1], high[1] - target[1]]) {
    for (const z of [low[2] - target[2], high[2] - target[2]]) {
      const toward = z * c - y * s;
      const up = y * c + z * s;
      const fit = Math.max(((high[0] - low[0]) * 0.5) / ratio, Math.abs(up));
      distance = Math.max(distance, toward + fit / (0.935 * tangent));
    }
  }
  // Keep depth precision on mobile GPUs: a brace is only a few mm behind the top.
  const depth = (high[1] - low[1]) * 0.5 * s + (high[2] - low[2]) * 0.5 * Math.abs(c) + 8;
  return {
    target,
    position: [target[0], target[1] - s * distance, target[2] + c * distance],
    fovDegrees,
    near: Math.max(1, distance - depth),
    far: distance + depth,
  };
}
