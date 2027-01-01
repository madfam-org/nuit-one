import { afterEach, describe, expect, it, vi } from 'vitest';
import { activateShell } from './offline.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

const practice = 'https://example.test/studio/practice/synesthesia?instrument=mandolin';

function start(windows: string[], previous = false, version = 'current') {
  const claim = vi.fn().mockResolvedValue(undefined);
  const matchAll = vi.fn().mockResolvedValue(windows.map((url) => ({ url })));
  const remove = vi.fn().mockResolvedValue(true);
  const scope = 'https://example.test/studio/';
  vi.stubGlobal('self', {
    registration: { scope },
    location: new URL(`service-worker.js?build=${version}`, scope),
    clients: { claim, matchAll },
  });
  const names = ['nuit-app-current', 'nuit-instruments-v1', 'nuit-audio-v1'];
  if (previous) names.push('nuit-app-previous');
  vi.stubGlobal('caches', { keys: async () => names, delete: remove });
  const activate = () => activateShell('nuit-app-current', 'current');
  return { activate, claim, matchAll, remove };
}

describe('first installation during instrument practice', () => {
  it('lets the only practice tab start offline synthesis workers without a reload', async () => {
    const { activate, claim, matchAll, remove } = start([practice]);
    await activate();
    expect(matchAll).toHaveBeenCalledWith({ type: 'window', includeUncontrolled: true });
    expect(claim).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('leaves an update to the browser and cleans only the old app shell', async () => {
    const { activate, claim, remove } = start([practice], true);
    await activate();
    expect(claim).not.toHaveBeenCalled();
    expect(remove.mock.calls).toEqual([['nuit-app-previous']]);
  });

  it.each([
    { windows: [] },
    { windows: [practice, practice] },
    { windows: [practice.replace('example.test', 'other.test')] },
    { windows: [practice, 'https://example.test/studio/dashboard'] },
    { windows: [practice.replace('synesthesia', 'guitar')] },
    { windows: [practice], version: 'older' },
  ])('leaves other sessions alone with $windows and $version', async ({ windows, version }) => {
    const { activate, claim } = start(windows, false, version);
    await activate();
    expect(claim).not.toHaveBeenCalled();
  });

  it('can fall back to an online reload when the browser declines control', async () => {
    const { activate, claim } = start([practice]);
    claim.mockRejectedValueOnce(new Error('No longer available'));
    await activate();
    expect(claim).toHaveBeenCalledTimes(1);
  });
});
