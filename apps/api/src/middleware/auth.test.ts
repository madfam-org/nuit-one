import { Hono } from 'hono';
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jwtAuth } from './auth.js';

describe('production API token verification', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const key = { ...(await exportJWK(publicKey)), kid: 'fixture-key' };
  const app = new Hono();
  app.get('/protected', jwtAuth, (c) => c.json(c.get('auth')));

  async function request(claims: JWTPayload = {}) {
    const token = await new SignJWT({
      sub: 'fixture-user',
      iss: 'https://auth.example.test/',
      aud: 'fixture-nuit-api',
      exp: Math.floor(Date.now() / 1000) + 300,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
      .sign(privateKey);
    return app.request('/protected', { headers: { Authorization: `Bearer ${token}` } });
  }

  beforeEach(() => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('JANUA_URL', 'https://auth.example.test/');
    vi.stubEnv('JANUA_AUDIENCE', 'fixture-nuit-api');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ keys: [key] })));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each(['JANUA_URL', 'JANUA_AUDIENCE'])('holds API access without %s before fetching keys', async (setting) => {
    vi.stubEnv(setting, '');
    expect((await request()).status).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves the subject and organization from verified claims', async () => {
    const response = await request({ org_id: 'fixture-workspace' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ userId: 'fixture-user', workspaceId: 'fixture-workspace' });
  });

  it.each([
    ['foreign audience', { aud: 'another-service' }],
    ['absent audience', { aud: undefined }],
    ['foreign issuer', { iss: 'https://another.example.test/' }],
    ['absent expiry', { exp: undefined }],
    ['absent subject', { sub: undefined }],
  ] as const)('rejects a signed token with %s', async (_case, claims) => {
    expect((await request(claims)).status).toBe(401);
  });
});
