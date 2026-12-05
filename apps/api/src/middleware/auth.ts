import { januaTokenPolicy } from '@nuit-one/shared';
import { createMiddleware } from 'hono/factory';
import * as jose from 'jose';

interface AuthContext {
  userId: string;
  workspaceId?: string;
}

declare module 'hono' {
  interface ContextVariableMap {
    auth: AuthContext;
  }
}

let jwks: jose.JSONWebKeySet | null = null;
let jwksIssuer: string | undefined;

async function getJWKS(issuer: string): Promise<jose.JSONWebKeySet> {
  if (!jwks || jwksIssuer !== issuer) {
    const response = await fetch(new URL('/.well-known/jwks.json', issuer));
    if (!response.ok) throw new Error(`Failed to fetch JWKS: ${response.status}`);
    jwks = (await response.json()) as jose.JSONWebKeySet;
    jwksIssuer = issuer;
  }
  return jwks;
}

export const DEV_USER_ID = '00000000-0000-0000-0000-000000000001';
export const DEV_WORKSPACE_ID = '00000000-0000-0000-0000-000000000002';

export const jwtAuth = createMiddleware(async (c, next) => {
  // Dev bypass: skip JWT validation in non-production
  if (process.env.NODE_ENV !== 'production') {
    c.set('auth', {
      userId: DEV_USER_ID,
      workspaceId: DEV_WORKSPACE_ID,
    });
    return next();
  }

  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json({ error: 'Missing authorization token' }, 401);
  }

  const policy = januaTokenPolicy(process.env.JANUA_URL, process.env.JANUA_AUDIENCE);
  if (!policy) return c.json({ error: 'Authentication is unavailable' }, 503);

  const token = authHeader.slice(7);

  try {
    const keySet = await getJWKS(policy.issuer);
    const JWKS = jose.createLocalJWKSet(keySet);
    const { payload } = await jose.jwtVerify(token, JWKS, policy);
    if (typeof payload.sub !== 'string' || !payload.sub.trim()) {
      return c.json({ error: 'Invalid or expired token' }, 401);
    }

    c.set('auth', {
      userId: payload.sub,
      workspaceId: payload.org_id as string | undefined,
    });

    await next();
  } catch {
    return c.json({ error: 'Invalid or expired token' }, 401);
  }
});
