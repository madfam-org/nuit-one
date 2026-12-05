/** Shared by web sessions and the API so neither can accept another audience. */
export function januaTokenPolicy(issuer: string | undefined, audience: string | undefined) {
  const expectedIssuer = issuer?.trim();
  const expectedAudience = audience?.trim();
  if (!expectedIssuer || !expectedAudience) return null;

  return {
    issuer: expectedIssuer,
    audience: expectedAudience,
    algorithms: ['RS256'],
    requiredClaims: ['sub', 'exp'],
  };
}
