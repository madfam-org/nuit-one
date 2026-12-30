import { afterEach, describe, expect, it, vi } from 'vitest';
import { init } from './hooks.client.js';

vi.mock('$app/environment', () => ({ dev: false, version: 'build + two' }));
vi.mock('$app/paths', () => ({ base: '/studio' }));

afterEach(() => vi.unstubAllGlobals());

describe('offline installer', () => {
  function browser(readyState: string) {
    const register = vi.fn().mockResolvedValue({});
    const events = new EventTarget();
    vi.stubGlobal('navigator', { serviceWorker: { register } });
    vi.stubGlobal('window', events);
    vi.stubGlobal('document', { readyState });
    return { register, events };
  }

  it('registers this shell once after the page loads', () => {
    const { register, events } = browser('interactive');
    init();
    expect(register).not.toHaveBeenCalled();
    events.dispatchEvent(new Event('load'));
    events.dispatchEvent(new Event('load'));
    expect(register).toHaveBeenCalledTimes(1);
    expect(register).toHaveBeenCalledWith('/studio/service-worker.js?build=build%20%2B%20two', {
      type: 'classic',
      updateViaCache: 'none',
    });
  });

  it('handles a late start and restricted offline storage', async () => {
    const { register } = browser('complete');
    register.mockRejectedValueOnce(new Error('Storage blocked'));
    await init();
    expect(register).toHaveBeenCalledTimes(1);
  });

  it('can open without a service worker', () => {
    vi.stubGlobal('navigator', {});
    expect(init).not.toThrow();
  });
});
