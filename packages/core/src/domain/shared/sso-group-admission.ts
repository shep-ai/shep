/**
 * Who may sign in to the web control center through OpenID Connect (spec 156).
 *
 * Shep has one identity per install, so there are no roles: either every user
 * the provider authenticates is admitted, or, when the operator names a
 * required group, only users whose groups claim contains it. The provider
 * remains the place for real access policy.
 */

/** Claim read when the operator does not name one (Okta, Authentik, Dex, Entra). */
export const DEFAULT_GROUPS_CLAIM = 'groups';

/** Separator for nested claim paths such as Keycloak's `realm_access.roles`. */
const CLAIM_PATH_SEPARATOR = '.';

/** A decoded set of claims: an ID token payload or a userinfo response. */
export type ClaimSet = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read a claim by name or dot path.
 *
 * A literal key wins over a path, because some providers use URL-shaped claim
 * names (`https://example.com/groups`) that contain dots.
 */
export function readClaim(claims: ClaimSet, path: string): unknown {
  if (Object.prototype.hasOwnProperty.call(claims, path)) return claims[path];

  let current: unknown = claims;
  for (const segment of path.split(CLAIM_PATH_SEPARATOR)) {
    if (!isRecord(current) || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

function containsGroup(claim: unknown, group: string): boolean {
  if (typeof claim === 'string') return claim === group;
  if (Array.isArray(claim)) return claim.some((member) => member === group);
  return false;
}

/**
 * Whether a signed-in user is admitted.
 *
 * @param sources - Claim sets in order of preference (ID token, then userinfo);
 *   the first that carries the claim decides, so a provider that sends the
 *   claim in the ID token is never second-guessed by userinfo.
 * @param claimPath - Claim name or dot path holding the groups.
 * @param requiredGroup - The group to require, or null to admit everyone.
 */
export function isAdmittedByGroup(
  sources: readonly (ClaimSet | null | undefined)[],
  claimPath: string,
  requiredGroup: string | null
): boolean {
  if (requiredGroup === null) return true;

  for (const source of sources) {
    if (!source) continue;
    const claim = readClaim(source, claimPath);
    if (claim !== undefined) return containsGroup(claim, requiredGroup);
  }
  return false;
}
