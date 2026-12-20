import { describe, expect, it } from 'vitest';
import { chooseView, hasWebGL2 } from './capability.js';

describe('chooseView', () => {
  it('draws the stage only when it is switched on, motion is wanted and WebGL 2 is there', () => {
    expect(chooseView({ enabled: true, reducedMotion: false, webgl2: true })).toEqual({ view: 'stage', reason: null });
  });

  it('shows the highway when the switch is off, whatever the browser can do', () => {
    expect(chooseView({ enabled: false, reducedMotion: false, webgl2: true })).toEqual({
      view: 'highway',
      reason: 'switched-off',
    });
  });

  it('shows the highway to a person who asked for less motion', () => {
    expect(chooseView({ enabled: true, reducedMotion: true, webgl2: true })).toEqual({
      view: 'highway',
      reason: 'reduced-motion',
    });
  });

  it('shows the highway without WebGL 2', () => {
    expect(chooseView({ enabled: true, reducedMotion: false, webgl2: false })).toEqual({
      view: 'highway',
      reason: 'no-webgl2',
    });
  });
});

describe('hasWebGL2', () => {
  it('is true when a canvas gives a WebGL 2 context', () => {
    expect(hasWebGL2(() => ({ getContext: (kind) => (kind === 'webgl2' ? {} : null) }))).toBe(true);
  });

  it('gives the context back once it has its answer', () => {
    let lost = 0;
    const context = { getExtension: () => ({ loseContext: () => (lost += 1) }) };
    expect(hasWebGL2(() => ({ getContext: () => context }))).toBe(true);
    expect(lost).toBe(1);
  });

  it('is false when it gives none', () => {
    expect(hasWebGL2(() => ({ getContext: () => null }))).toBe(false);
  });

  it('is false when asking throws, or there is no document at all', () => {
    expect(
      hasWebGL2(() => ({
        getContext: () => {
          throw new Error('blocked');
        },
      })),
    ).toBe(false);
    expect(hasWebGL2()).toBe(false);
  });
});
