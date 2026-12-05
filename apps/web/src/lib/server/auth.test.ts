import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeCodeForTokens, fetchUserInfo, refreshAccessToken, verifyToken } from './auth.js';

const env = vi.hoisted(() => ({
  JANUA_URL: 'https://auth.example.test/',
  JANUA_CLIENT_ID: 'fixture-client',
  JANUA_CLIENT_SECRET: 'fixture-secret',
  JANUA_REDIRECT_URI: 'https://nuit.example.test/auth/callback',
  JANUA_AUDIENCE: 'fixture-nuit-api',
}));
vi.mock('$env/dynamic/private', () => ({ env }));

afterEach(() => {
  env.JANUA_AUDIENCE = 'fixture-nuit-api';
  vi.unstubAllGlobals();
});

describe('Janua provider requests', () => {
  it('does not exchange or refresh tokens when the audience is missing', async () => {
    env.JANUA_AUDIENCE = '';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(exchangeCodeForTokens('fixture-code', 'fixture-verifier')).rejects.toThrow('not configured');
    await expect(refreshAccessToken('fixture-refresh')).rejects.toThrow('not configured');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      'authorization_code',
      () => exchangeCodeForTokens('fixture-code', 'fixture-verifier'),
      {
        code: 'fixture-code',
        code_verifier: 'fixture-verifier',
        redirect_uri: 'https://nuit.example.test/auth/callback',
      },
    ],
    ['refresh_token', () => refreshAccessToken('fixture-refresh'), { refresh_token: 'fixture-refresh' }],
  ] as const)('posts the %s grant to the advertised token endpoint', async (grant, request, fields) => {
    const tokens = { access_token: 'fixture-access', expires_in: 300, token_type: 'Bearer' };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(tokens));
    vi.stubGlobal('fetch', fetchMock);

    await expect(request()).resolves.toEqual(tokens);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://auth.example.test/api/v1/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: expect.any(URLSearchParams),
    });
    expect(Object.fromEntries(fetchMock.mock.calls[0][1].body)).toEqual({
      grant_type: grant,
      client_id: 'fixture-client',
      client_secret: 'fixture-secret',
      ...fields,
    });
  });

  it('reads the bearer session from the advertised UserInfo endpoint', async () => {
    const user = { sub: 'fixture-user' };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(user));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchUserInfo('fixture-access')).resolves.toEqual(user);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://auth.example.test/api/v1/oauth/userinfo', {
      headers: { Authorization: 'Bearer fixture-access' },
    });
  });
});

describe('production session token verification', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true });
  const key = { ...(await exportJWK(publicKey)), kid: 'fixture-key' };

  async function sign(claims: JWTPayload = {}) {
    return new SignJWT({
      sub: 'fixture-user',
      iss: 'https://auth.example.test/',
      aud: 'fixture-nuit-api',
      exp: Math.floor(Date.now() / 1000) + 300,
      ...claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
      .sign(privateKey);
  }

  beforeEach(() => {
    env.JANUA_AUDIENCE = 'fixture-nuit-api';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ keys: [key] })));
  });

  it('holds verification without a configured audience before fetching keys', async () => {
    env.JANUA_AUDIENCE = '';
    await expect(verifyToken(await sign())).rejects.toThrow('Janua token verification is not configured');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves the subject, organization and roles from verified claims', async () => {
    await expect(verifyToken(await sign({ org_id: 'fixture-workspace', roles: ['manager'] }))).resolves.toEqual({
      userId: 'fixture-user',
      workspaceId: 'fixture-workspace',
      roles: ['manager'],
    });
  });

  it.each([
    ['foreign audience', { aud: 'another-service' }],
    ['absent audience', { aud: undefined }],
    ['foreign issuer', { iss: 'https://another.example.test/' }],
    ['absent expiry', { exp: undefined }],
    ['absent subject', { sub: undefined }],
  ] as const)('rejects a signed token with %s', async (_case, claims) => {
    await expect(verifyToken(await sign(claims))).rejects.toThrow();
  });
});
