import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './+server.js';

const { exchangeCodeForTokens, verifyToken } = vi.hoisted(() => ({
  exchangeCodeForTokens: vi.fn(),
  verifyToken: vi.fn(),
}));
vi.mock('$lib/server/auth.js', () => ({ exchangeCodeForTokens, verifyToken }));

afterEach(() => vi.resetAllMocks());

describe('Janua callback session', () => {
  const tokens = { access_token: 'fixture-access', refresh_token: 'fixture-refresh', expires_in: 300 };

  function callback(practice?: string) {
    return {
      url: new URL('https://nuit.example.test/auth/callback?code=fixture-code&state=fixture-state'),
      cookies: {
        get: vi
          .fn()
          .mockReturnValue(JSON.stringify({ state: 'fixture-state', codeVerifier: 'fixture-verifier', practice })),
        delete: vi.fn(),
        set: vi.fn(),
      },
    } as unknown as Parameters<typeof GET>[0];
  }

  it('reduces a provider failure to a fixed recovery code without issuing a session', async () => {
    const event = callback();
    event.url.searchParams.set('error', 'untrusted provider text');

    await expect(GET(event)).rejects.toMatchObject({ status: 302, location: '/auth/login?error=access_denied' });
    expect(exchangeCodeForTokens).not.toHaveBeenCalled();
    expect(event.cookies.set).not.toHaveBeenCalled();
  });

  it('stores no token cookies when the returned access token fails verification', async () => {
    const event = callback();
    exchangeCodeForTokens.mockResolvedValue(tokens);
    verifyToken.mockRejectedValue(new Error('unexpected audience'));

    await expect(GET(event)).rejects.toMatchObject({
      status: 302,
      location: '/auth/login?error=token_exchange_failed',
    });
    expect(verifyToken).toHaveBeenCalledWith(tokens.access_token);
    expect(event.cookies.set).not.toHaveBeenCalled();
  });

  it('opens the saved practice position after a successful sign-in', async () => {
    const event = callback('instrument=violin&port=37');
    exchangeCodeForTokens.mockResolvedValue(tokens);
    verifyToken.mockResolvedValue({ userId: 'fixture-user' });

    await expect(GET(event)).rejects.toMatchObject({
      status: 302,
      location: '/practice/synesthesia?instrument=violin&port=37',
    });
  });

  it('stores the existing session cookies after successful verification', async () => {
    const event = callback();
    exchangeCodeForTokens.mockResolvedValue(tokens);
    verifyToken.mockResolvedValue({ userId: 'fixture-user' });

    await expect(GET(event)).rejects.toMatchObject({ status: 302, location: '/dashboard' });
    expect(event.cookies.set).toHaveBeenCalledWith(
      'nuit_session',
      tokens.access_token,
      expect.objectContaining({ httpOnly: true }),
    );
    expect(event.cookies.set).toHaveBeenCalledWith(
      'nuit_refresh',
      tokens.refresh_token,
      expect.objectContaining({ httpOnly: true }),
    );
  });
});
