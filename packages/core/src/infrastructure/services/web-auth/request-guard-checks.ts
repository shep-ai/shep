/**
 * Control-center request guard: checks shared by the token-only policy and the
 * single sign-on branch. Pure; see `request-guard.ts` for the threat model.
 */

import {
  BEARER_PREFIX,
  DENY_REASON,
  HTTP_FORBIDDEN,
  SAFE_METHODS,
  SAME_ORIGIN_FETCH_SITES,
  type GuardDecision,
  type GuardPolicy,
  type GuardRequest,
  type TokenComparator,
} from './request-guard-constants';
import { isAllowedOrigin, originFromReferer } from './request-guard-hosts';

type Denial = Extract<GuardDecision, { kind: 'deny' }>;

export function isSafeMethod(method: string): boolean {
  return (SAFE_METHODS as readonly string[]).includes(method.toUpperCase());
}

/** True when the install token arrived in a header a foreign page cannot set. */
export function usesHeaderCredential(
  request: GuardRequest,
  policy: GuardPolicy,
  eq: TokenComparator
): boolean {
  const authorization = request.authorization?.trim() ?? '';
  if (authorization.toLowerCase().startsWith(BEARER_PREFIX.toLowerCase())) {
    return eq(policy.token, authorization.slice(BEARER_PREFIX.length).trim());
  }
  return eq(policy.token, request.headerToken);
}

/**
 * Fetch metadata. A SameSite cookie is scoped to the registrable domain and
 * ignores the port, so http://localhost:8080 is "same-site" and does receive
 * the cookie. Only this check rejects it.
 */
export function crossSiteDenial(request: GuardRequest): Denial | null {
  if (
    request.secFetchSite &&
    !(SAME_ORIGIN_FETCH_SITES as readonly string[]).includes(request.secFetchSite.toLowerCase())
  ) {
    return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.CrossSiteRequest };
  }
  return null;
}

/** CSRF: a state-changing request must name the document that issued it. */
export function originDenial(request: GuardRequest, policy: GuardPolicy): Denial | null {
  const origin = request.origin ?? originFromReferer(request.referer);
  if (!isAllowedOrigin(origin, policy)) {
    return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.OriginNotAllowed };
  }
  return null;
}
