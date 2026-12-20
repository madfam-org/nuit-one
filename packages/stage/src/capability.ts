/**
 * Whether the stage is drawn at all. It is one of two views of the same part: where it cannot or
 * should not be drawn, the flat highway is shown instead, and the flat highway always stays.
 */

export type StageView = 'stage' | 'highway';

export type FallbackReason = 'switched-off' | 'reduced-motion' | 'no-webgl2';

export interface StageConditions {
  /** The feature switch. Off unless the server says otherwise. */
  readonly enabled: boolean;
  /** The person asked their system for less motion. */
  readonly reducedMotion: boolean;
  /** The browser gives a WebGL 2 context. */
  readonly webgl2: boolean;
}

export interface ViewChoice {
  readonly view: StageView;
  /** Why the highway is shown. Null when the stage is. */
  readonly reason: FallbackReason | null;
}

/** The switch first, then the person's preference, then what the browser can do. */
export function chooseView(conditions: StageConditions): ViewChoice {
  if (!conditions.enabled) return { view: 'highway', reason: 'switched-off' };
  if (conditions.reducedMotion) return { view: 'highway', reason: 'reduced-motion' };
  if (!conditions.webgl2) return { view: 'highway', reason: 'no-webgl2' };
  return { view: 'stage', reason: null };
}

interface ContextLike {
  getExtension?(name: 'WEBGL_lose_context'): { loseContext(): void } | null;
}

interface CanvasLike {
  getContext(kind: 'webgl2'): ContextLike | null;
}

/**
 * True when a WebGL 2 context can be made. The canvas is a throwaway: nothing is drawn on it, and
 * its context is given back at once, since a browser allows only so many.
 */
export function hasWebGL2(createCanvas: () => CanvasLike = () => document.createElement('canvas')): boolean {
  try {
    const context = createCanvas().getContext('webgl2');
    if (context == null) return false;
    context.getExtension?.('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}
