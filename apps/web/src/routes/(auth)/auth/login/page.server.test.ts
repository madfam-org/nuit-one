import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { afterLogin, loginFor, practiceSelection } from '$lib/server/practice-link.js';

const mockEnv: Record<string, string | undefined> = {};
vi.mock('$env/dynamic/private', () => ({ env: mockEnv }));

const { load } = await import('./+page.server.js');

const FULL_CONFIG = {
  JANUA_URL: 'https://auth.example.test',
  JANUA_CLIENT_ID: 'nuit-one',
  JANUA_CLIENT_SECRET: 'placeholder',
  JANUA_REDIRECT_URI: 'https://nuit.example.test/auth/callback',
  JANUA_AUDIENCE: 'fixture-nuit-api',
};

function event(query = '', acceptLanguage = 'en') {
  const url = new URL(`https://nuit.example.test/auth/login${query}`);
  return {
    url,
    request: new Request(url, { headers: { 'accept-language': acceptLanguage } }),
    cookies: { set: vi.fn() },
    setHeaders: vi.fn(),
  } as unknown as Parameters<typeof load>[0];
}

describe('/auth/login load (production)', () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.NODE_ENV = 'production';
    for (const key of Object.keys(mockEnv)) delete mockEnv[key];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    vi.restoreAllMocks();
  });

  it('answers 503 with a plain message, not a 500, when the Janua client id is missing', async () => {
    Object.assign(mockEnv, FULL_CONFIG, { JANUA_CLIENT_ID: undefined });
    await expect(load(event())).rejects.toMatchObject({
      status: 503,
      body: { message: "Sign-in isn't available right now. Please try again later." },
    });
    expect(console.error).toHaveBeenCalledWith('[auth] sign-in unavailable: JANUA_CLIENT_ID not set');
  });

  it('names every missing setting and never logs values', async () => {
    Object.assign(mockEnv, { JANUA_CLIENT_SECRET: 'placeholder' });
    await expect(load(event())).rejects.toMatchObject({ status: 503 });
    const logged = vi.mocked(console.error).mock.calls[0][0] as string;
    expect(logged).toBe(
      '[auth] sign-in unavailable: JANUA_URL, JANUA_CLIENT_ID, JANUA_REDIRECT_URI, JANUA_AUDIENCE not set',
    );
    expect(logged).not.toContain('placeholder');
  });

  it('keeps sign-in held when only the audience is missing', async () => {
    Object.assign(mockEnv, FULL_CONFIG, { JANUA_AUDIENCE: ' ' });
    const ev = event();
    await expect(load(ev)).rejects.toMatchObject({ status: 503 });
    expect(ev.cookies.set).not.toHaveBeenCalled();
  });

  it('redirects to Janua with PKCE when configured', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const ev = event();
    const thrown = (await Promise.resolve(load(ev)).catch((e: unknown) => e)) as { status: number; location: string };
    expect(thrown.status).toBe(302);
    const location = new URL(thrown.location);
    expect(location.origin + location.pathname).toBe('https://auth.example.test/api/v1/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('nuit-one');
    expect(location.searchParams.get('redirect_uri')).toBe(FULL_CONFIG.JANUA_REDIRECT_URI);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.has('prompt')).toBe(false);
    expect(ev.cookies.set).toHaveBeenCalledWith('nuit_oauth_state', expect.any(String), expect.any(Object));
  });

  it('carries both theremin positions and the duration through the sign-in return', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const original =
      '/practice/synesthesia?instrument=theremin&port=60&effort=68&to=0&sweep=1375&shift=-31.766654&view=inspect&lang=es';
    const dest = loginFor(new URL(original + '&mix=20&signal=clean', 'https://nuit.example.test'));
    const ev = event(new URL(dest, 'https://nuit.example.test').search);
    await expect(Promise.resolve(load(ev))).rejects.toMatchObject({ status: 302 });
    const state = JSON.parse(vi.mocked(ev.cookies.set).mock.calls[0][1]);
    expect(afterLogin(state.practice)).toBe(original);
    for (const extra of ['&to=0&sweep=100', '&to=60&sweep=2401', '&to=34', '&to=1&sweep=200&sweep=100']) {
      expect(afterLogin('instrument=theremin&port=0' + extra)).toBe('/practice/synesthesia?instrument=theremin&port=0');
    }
    expect(afterLogin('instrument=violin&port=3&to=4&sweep=1000&shift=50')).toBe(
      '/practice/synesthesia?instrument=violin&port=3&shift=50',
    );
  });

  it('keeps a single bounded drive through sign-in and discards ambiguous choices', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const original =
      '/practice/synesthesia?instrument=violin&port=53&effort=32&fit=0&contact=17&hardness=0&technique=pizzicato&shift=4.432123&lang=es';
    const dest = loginFor(new URL(original, 'https://nuit.example.test'));
    const ev = event(new URL(dest, 'https://nuit.example.test').search);
    await expect(Promise.resolve(load(ev))).rejects.toMatchObject({ status: 302 });
    const state = JSON.parse(vi.mocked(ev.cookies.set).mock.calls[0][1]);
    expect(afterLogin(state.practice)).toBe(original);
    for (const extra of [
      'fit=15&fit=45',
      'fit=-1',
      'contact=99',
      'contact=4&contact=4',
      'hardness=0&hardness=1',
      'hardness=-1',
      'stroke=reverse&stroke=forward',
      'stroke=up',
      'effort=1&effort=1',
      'shift=5&shift=10',
      'technique=unknown',
      'technique=nail&technique=tasto',
    ]) {
      expect(afterLogin('instrument=classical-guitar&' + extra)).toBe(
        '/practice/synesthesia?instrument=classical-guitar',
      );
    }
  });

  it('retains a valid air gesture through the sign-in return path', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const original = '/practice/synesthesia?instrument=reed-organ&port=12&air=1400&effort=65&view=inspect&lang=es';
    const dest = loginFor(new URL(original + '&mix=20', 'https://nuit.example.test'));
    const ev = event(new URL(dest, 'https://nuit.example.test').search);
    await expect(Promise.resolve(load(ev))).rejects.toMatchObject({ status: 302 });
    const state = JSON.parse(vi.mocked(ev.cookies.set).mock.calls[0][1]);
    expect(afterLogin(state.practice)).toBe(original);
    expect(afterLogin('instrument=flute&air=2005')).toBe('/practice/synesthesia?instrument=flute');
    expect(afterLogin('air=400')).toBe('/practice/synesthesia');
  });

  it('preserves a reviewed guitar signal and effort and drops incompatible controls', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const original = '/practice/synesthesia?instrument=electric-guitar&port=48&signal=clean&effort=30&view=inspect';
    const dest = loginFor(new URL(original + '&technique=nail', 'https://nuit.example.test'));
    const ev = event(new URL(dest, 'https://nuit.example.test').search);
    await expect(Promise.resolve(load(ev))).rejects.toMatchObject({ status: 302 });
    const state = JSON.parse(vi.mocked(ev.cookies.set).mock.calls[0][1]);
    expect(afterLogin(state.practice)).toBe(original);
    expect(afterLogin('instrument=flute&signal=clean&effort=30')).toBe(
      '/practice/synesthesia?instrument=flute&effort=30',
    );
    expect(afterLogin('instrument=saxophone&signal=clean&air=300&effort=54')).toBe(
      '/practice/synesthesia?instrument=saxophone&air=300&effort=54',
    );
    expect(afterLogin('instrument=electric-guitar&signal=other&effort=101')).toBe(
      '/practice/synesthesia?instrument=electric-guitar',
    );
  });

  it('retains only the reed organ main register with the air envelope', () => {
    const original = '/practice/synesthesia?instrument=reed-organ&port=12&air=1400&effort=68&register=main';
    const login = loginFor(new URL(original, 'https://nuit.example.test'));
    const query = new URL(login, 'https://nuit.example.test').searchParams;
    expect(afterLogin(practiceSelection(query))).toEqual(original);
    expect(afterLogin('instrument=reed-organ&register=invalid')).toBe('/practice/synesthesia?instrument=reed-organ');
    expect(afterLogin('instrument=drum-kit&register=main')).toBe('/practice/synesthesia?instrument=drum-kit');
  });

  it('preserves oscillator balance through login only for the synthesizer', () => {
    for (const mix of [0, 37, 50, 100]) {
      const original = `/practice/synesthesia?instrument=synthesizer&port=24&effort=68&mix=${mix}&view=inspect`;
      const login = loginFor(new URL(original + '&extra=y', 'https://nuit.example.test'));
      const query = new URL(login, 'https://nuit.example.test').searchParams;
      expect(afterLogin(practiceSelection(query))).toEqual(original);
    }
    expect(afterLogin('instrument=flute&mix=70')).toBe('/practice/synesthesia?instrument=flute');
    expect(afterLogin('instrument=synthesizer&mix=110')).toBe('/practice/synesthesia?instrument=synthesizer');
  });

  it('keeps a shared position and inspection mode with this login', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const original = '/practice/synesthesia?instrument=classical-guitar&port=62&view=inspect&lang=es';
    const dest = loginFor(new URL(original + '&tab=extra', 'https://nuit.example.test'));
    const ev = event(new URL(dest, 'https://nuit.example.test').search);
    await expect(Promise.resolve(load(ev))).rejects.toMatchObject({ status: 302 });
    const state = JSON.parse(vi.mocked(ev.cookies.set).mock.calls[0][1]);
    expect(afterLogin(state.practice)).toBe(original);
    expect(loginFor(new URL('https://nuit.example.test/practice'))).toBe('/auth/login');
    expect(afterLogin(undefined)).toBe('/dashboard');
    expect(afterLogin('')).toBe('/practice/synesthesia');
    expect(afterLogin('instrument=piano&port=abc&lang=en')).toBe('/practice/synesthesia?instrument=piano');
  });

  it('stops after provider denial and chooses the preferred supported language', async () => {
    Object.assign(mockEnv, FULL_CONFIG);
    const ev = event('?error=access_denied', 'fr, es-MX;q=0.7, en;q=0.4');
    await expect(load(ev)).resolves.toEqual({ devMode: false, failure: 'denied', language: 'es' });
    expect(ev.cookies.set).not.toHaveBeenCalled();
    expect(ev.setHeaders).toHaveBeenCalledWith({ 'cache-control': 'no-store' });
  });

  it.each([
    'invalid_callback',
    'state_expired',
    'state_mismatch',
    'token_exchange_failed',
    '<arbitrary input>',
    '',
  ])('renders generic recovery without reflecting the error or restarting OAuth for %j', async (error) => {
    Object.assign(mockEnv, FULL_CONFIG);
    const ev = event(`?error=${encodeURIComponent(error)}`, 'es;q=0.2, en-GB;q=0.8');
    await expect(load(ev)).resolves.toEqual({ devMode: false, failure: 'failed', language: 'en' });
    expect(ev.cookies.set).not.toHaveBeenCalled();
  });
});
