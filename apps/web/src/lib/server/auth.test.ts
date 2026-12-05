import { afterEach, describe, expect, it, vi } from 'vitest';
import { exchangeCodeForTokens, fetchUserInfo, refreshAccessToken } from './auth.js';

vi.mock('$env/dynamic/private', () => ({
  env: {
    JANUA_URL: 'https://auth.example.test/',
    JANUA_CLIENT_ID: 'fixture-client',
    JANUA_CLIENT_SECRET: 'fixture-secret',
    JANUA_REDIRECT_URI: 'https://nuit.example.test/auth/callback',
  },
}));

afterEach(() => vi.unstubAllGlobals());

describe('Janua provider requests', () => {
  it.each([
    ['authorization_code', () => exchangeCodeForTokens('fixture-code', 'fixture-verifier'), {
      code: 'fixture-code',
      code_verifier: 'fixture-verifier',
      redirect_uri: 'https://nuit.example.test/auth/callback',
    }],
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
