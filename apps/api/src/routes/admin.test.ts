import type { serve } from '@hono/node-server';
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const effects = vi.hoisted(() => ({
  serve: vi.fn<typeof serve>(),
  connect: vi.fn(),
  expire: vi.fn(),
  stats: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@hono/node-server', () => ({ serve: effects.serve }));
vi.mock('../middleware/db.js', async () => {
  const { createMiddleware } = await import('hono/factory');
  return {
    getDb: vi.fn(),
    dbMiddleware: createMiddleware(async (_c, next) => {
      effects.connect();
      await next();
    }),
  };
});
vi.mock('../lib/content-lifecycle.js', () => ({
  expireStaleContent: effects.expire,
  getStorageStats: effects.stats,
}));
vi.mock('../lib/chart-scrapers/index.js', () => ({ refreshAllCharts: effects.refresh }));

describe('Nuit One global administration hold', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const publicJwk = { ...(await exportJWK(publicKey)), kid: 'member-key' };
  await import('../index.js');
  const started = effects.serve.mock.calls[0]?.[0];
  if (!started) throw new Error('Nuit One did not register its API handler');
  const fetchHandler = started.fetch;

  async function request(path: string, init?: RequestInit) {
    const response = await fetchHandler(
      new Request(`https://nuit.example.test${path}`, init),
      {} as Parameters<typeof fetchHandler>[1],
    );
    if (!(response instanceof Response)) throw new Error('Expected a Nuit One API response');
    return response;
  }

  async function headers(claims: JWTPayload = {}) {
    const token = await new SignJWT({
      sub: 'fixture-member',
      org_id: 'fixture-workspace',
      iss: 'https://auth.example.test/',
      aud: 'fixture-nuit-api',
      exp: Math.floor(Date.now() / 1000) + 300,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'member-key' })
      .sign(privateKey);
    return { Authorization: `Bearer ${token}` };
  }

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JANUA_URL', 'https://auth.example.test/');
    vi.stubEnv('JANUA_AUDIENCE', 'fixture-nuit-api');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ keys: [publicJwk] })));
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ['GET', 'storage-stats'],
    ['GET', 'catalog-stats'],
    ['POST', 'expire-content'],
    ['POST', 'refresh-charts'],
  ])('blocks a signed member from %s /api/admin/%s before connecting to the database', async (method, route) => {
    const response = await request(`/api/admin/${route}`, { method, headers: await headers() });
    expect(response.status).toBe(403);
    expect(effects.connect).not.toHaveBeenCalled();
    expect(effects.expire).not.toHaveBeenCalled();
    expect(effects.refresh).not.toHaveBeenCalled();
    expect(effects.stats).not.toHaveBeenCalled();
  });

  it('keeps the global routes held even with a signed generic admin claim', async () => {
    const response = await request('/api/admin/catalog-stats', {
      headers: await headers({ is_admin: true, roles: ['admin'] }),
    });
    expect(response.status).toBe(403);
    expect(effects.connect).not.toHaveBeenCalled();
  });

  it('retains the anonymous 401 and continues to admit member requests to their normal handlers', async () => {
    expect((await request('/api/admin/catalog-stats')).status).toBe(401);
    expect(effects.connect).not.toHaveBeenCalled();
    const response = await request('/api/stems/split', {
      method: 'POST',
      headers: { ...(await headers()), 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Missing trackId' });
    expect(effects.connect).toHaveBeenCalledOnce();
  });

  it('holds administration when the runtime environment is missing', async () => {
    vi.stubEnv('NODE_ENV', '');
    expect((await request('/api/admin/storage-stats')).status).toBe(403);
    expect(effects.connect).not.toHaveBeenCalled();
  });

  it('allows the existing local development route', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    effects.stats.mockResolvedValue({ totalStemBytes: 1048576 });
    const response = await request('/api/admin/storage-stats');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ totalStemBytes: 1048576, totalStemMB: 1 });
    expect(effects.connect).toHaveBeenCalledOnce();
  });
});
