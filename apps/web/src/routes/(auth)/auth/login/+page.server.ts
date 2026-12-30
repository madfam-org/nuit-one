import { error, redirect } from '@sveltejs/kit';
import { generateAuthUrl, generateCodeVerifier, generateRandomState, missingAuthConfig } from '$lib/server/auth.js';
import { practiceSelection } from '$lib/server/practice-link.js';
import type { PageServerLoad } from './$types';

function loginLanguage(acceptLanguage: string | null): 'en' | 'es' {
  let language: 'en' | 'es' = 'en';
  let highest = 0;
  for (const preference of acceptLanguage?.split(',') ?? []) {
    const [tag, parameter] = preference.trim().toLowerCase().split(';');
    const base = tag.split('-')[0];
    const weight = parameter === undefined ? 1 : Number(parameter.trim().replace(/^q=/, ''));
    if ((base === 'en' || base === 'es') && weight > highest && weight <= 1) {
      language = base;
      highest = weight;
    }
  }
  return language;
}

export const load: PageServerLoad = async ({ cookies, request, setHeaders, url }) => {
  // In dev mode, let the page render with the dev bypass button
  if (process.env.NODE_ENV !== 'production') {
    return { devMode: true };
  }

  // Without the Janua settings the redirect below throws and visitors get a
  // bare 500. Say plainly that sign-in is down, and log which settings are
  // missing (names only) so the operator sees the cause in the pod logs.
  const missing = missingAuthConfig();
  if (missing.length > 0) {
    console.error(`[auth] sign-in unavailable: ${missing.join(', ')} not set`);
    error(503, "Sign-in isn't available right now. Please try again later.");
  }

  // End the failed transaction before generating state for another one.
  // Unknown error values take the generic recovery path and stay out of page data.
  if (url.searchParams.has('error')) {
    const failure = url.searchParams.get('error') === 'access_denied' ? 'denied' : 'failed';
    setHeaders({ 'cache-control': 'no-store' });
    return { devMode: false, failure, language: loginLanguage(request.headers.get('accept-language')) } as const;
  }

  // Production: generate OAuth state and PKCE, redirect to Janua
  const state = generateRandomState();
  const codeVerifier = generateCodeVerifier();

  // Store state + verifier in a short-lived httpOnly cookie
  cookies.set(
    'nuit_oauth_state',
    JSON.stringify({ state, codeVerifier, practice: practiceSelection(url.searchParams) }),
    {
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      maxAge: 600, // 10 minutes
    },
  );

  const authorizeUrl = await generateAuthUrl(state, codeVerifier);
  return redirect(302, authorizeUrl);
};
