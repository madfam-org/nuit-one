import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockEnv: Record<string, string | undefined> = {};
vi.mock('$env/dynamic/private', () => ({ env: mockEnv }));

const { twinStageEnabled } = await import('./twin-stage.js');

describe('twinStageEnabled', () => {
  beforeEach(() => {
    for (const key of Object.keys(mockEnv)) delete mockEnv[key];
  });

  it('is off when nothing is set, as in production', () => {
    expect(twinStageEnabled()).toBe(false);
  });

  it.each(['', 'false', '1', 'TRUE', 'yes', ' true'])('is off for %j', (value) => {
    mockEnv.TWIN_STAGE_ENABLED = value;
    expect(twinStageEnabled()).toBe(false);
  });

  it('is on only for exactly true', () => {
    mockEnv.TWIN_STAGE_ENABLED = 'true';
    expect(twinStageEnabled()).toBe(true);
  });
});
