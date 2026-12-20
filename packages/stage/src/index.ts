/**
 * `@nuit-one/stage`: a twin pack, the events to play and a time. This entry has no dependency on
 * three.js or on any framework: it is what a page needs to decide whether to draw the stage at all,
 * and everything about a frame that can be computed without drawing it. The scene itself is
 * `@nuit-one/stage/three`.
 */

export { type Framing, type FramingOptions, frameNeck, type NeckSpan, neckSpan } from './camera.js';
export {
  chooseView,
  type FallbackReason,
  hasWebGL2,
  type StageConditions,
  type StageView,
  type ViewChoice,
} from './capability.js';
export {
  comingAfter,
  type EventIndex,
  indexEvents,
  MIN_SOUNDING_SECONDS,
  nextAfter,
  type StageContact,
  type StageEvent,
  type StageTarget,
  type StageTechnique,
  soundingAt,
  soundingEnd,
  startedBefore,
} from './events.js';
export {
  buildStageModel,
  DEFAULT_SETTINGS,
  describePlacement,
  type MarkState,
  type StageFrame,
  type StageModel,
  type StageSettings,
  type StringMotion,
  stageFrame,
  stringMotion,
  swingHz,
  type TargetMark,
} from './frame.js';
export { fitAxisScale, longestAxis, type MeshArrays, sameTriangles, subdivideAlongAxis } from './geometry.js';
export { loadTwinPack, type PackLoaderOptions, type TwinPack, TwinPackError } from './pack.js';
export { harmonicPartial, type PlacedEvents, type Placement, type PlacementKind, placeEvents } from './placement.js';
export {
  indexTwin,
  isTwinData,
  TWIN_CONTRACT,
  type TwinData,
  type TwinFret,
  type TwinIndex,
  type TwinNode,
  type TwinPlayable,
  type TwinString,
  type Vec3,
} from './twin.js';
