/**
 * Control-center request guard policy.
 *
 * Pure decision logic for the web UI's `proxy.ts` and for the HTTP
 * server's WebSocket upgrade path (`upgrade-guard.ts`), which never reaches
 * that proxy. Kept free of Next.js types so the exploit cases can be
 * reproduced directly in unit tests.
 *
 * Threat model: the daemon listens on loopback, which is NOT a trust
 * boundary. Any page the operator visits can issue requests to the port, and
 * a `GET` with a side effect needs no CSRF token, no preflight and no
 * readable response — the request itself is the exploit. `Request.json()`
 * ignores Content-Type, so a foreign page can deliver a JSON body as a CORS
 * simple request with no preflight; a Content-Type check is therefore NOT
 * sufficient CSRF protection.
 *
 * The policy is four independent gates:
 *
 *  1. Per-install bearer token (cookie, `Authorization: Bearer`, or the
 *     `x-shep-token` header), compared in constant time.
 *  2. Host header validation — stops DNS rebinding.
 *  3. Origin/Referer validation on every state-changing request.
 *  4. Fetch metadata (`Sec-Fetch-Site`) — stops same-site-different-port
 *     pages, which a SameSite cookie alone does not cover.
 */

import {
  API_PATH_PREFIX,
  BEARER_PREFIX,
  DENY_REASON,
  EXTERNALLY_AUTHENTICATED_PATHS,
  HTTP_FORBIDDEN,
  HTTP_UNAUTHORIZED,
  SAFE_METHODS,
  SAME_ORIGIN_FETCH_SITES,
  type GuardDecision,
  type GuardPolicy,
  type GuardRequest,
  type TokenComparator,
} from './request-guard-constants';
import { isAllowedHost, isAllowedOrigin, originFromReferer } from './request-guard-hosts';

export * from './request-guard-constants';
export * from './request-guard-hosts';

/**
 * Only these exact endpoints verify their own callers. Never exempt children:
 * a raw prefix can contain dot segments or encoded separators that routing
 * later resolves to an unrelated API. A trailing slash is the only alias.
 */
export function isExternallyAuthenticatedPath(pathname: string): boolean {
  return EXTERNALLY_AUTHENTICATED_PATHS.some(
    (allowed) => pathname === allowed || pathname === `${allowed}/`
  );
}

function isSafeMethod(method: string): boolean {
  return (SAFE_METHODS as readonly string[]).includes(method.toUpperCase());
}

function presentedToken(request: GuardRequest): string | null {
  const authorization = request.authorization?.trim() ?? '';
  if (authorization.toLowerCase().startsWith(BEARER_PREFIX.toLowerCase())) {
    const value = authorization.slice(BEARER_PREFIX.length).trim();
    if (value.length > 0) return value;
  }

  if (request.headerToken) return request.headerToken;
  if (request.cookieToken) return request.cookieToken;
  if (request.queryToken) return request.queryToken;

  return null;
}

/** True when the credential arrived in a header a foreign page cannot set. */
function usesHeaderCredential(request: GuardRequest, policy: GuardPolicy, eq: TokenComparator) {
  const authorization = request.authorization?.trim() ?? '';
  if (authorization.toLowerCase().startsWith(BEARER_PREFIX.toLowerCase())) {
    return eq(policy.token, authorization.slice(BEARER_PREFIX.length).trim());
  }
  return eq(policy.token, request.headerToken);
}

/**
 * Decide whether a request may proceed.
 *
 * `compareTokens` is injected so the pure policy stays independent of Node's
 * crypto module; `proxy.ts` passes the constant-time comparator.
 */
export function evaluateRequest(
  request: GuardRequest,
  policy: GuardPolicy,
  compareTokens: TokenComparator = defaultCompareTokens
): GuardDecision {
  // 1. Routes with their own authentication arrive from the public internet
  //    through the tunnel, so they precede the loopback Host check.
  if (isExternallyAuthenticatedPath(request.pathname)) {
    return { kind: 'allow', setSessionCookie: false };
  }

  // 2. Host validation — DNS rebinding defence, applied to every request.
  if (!isAllowedHost(request.host, policy)) {
    return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.HostNotAllowed };
  }

  const authenticated = compareTokens(policy.token, presentedToken(request));
  const isApi = request.pathname.startsWith(API_PATH_PREFIX);

  // 3. HTML pages. The daemon serves the UI, so a page response is where the
  //    browser is handed its session cookie — gating that bootstrap would
  //    leave no way to ever obtain one. Operators who want pages gated too
  //    set SHEP_WEB_REQUIRE_TOKEN=1 and open the tokenised URL.
  if (!isApi) {
    if (policy.requireTokenForPages && !authenticated) {
      return { kind: 'deny', status: HTTP_UNAUTHORIZED, reason: DENY_REASON.MissingCredential };
    }

    // A Server Action is a POST to a *page* path, not to /api/*, so the CSRF
    // check has to cover page routes as well. Next.js performs its own
    // Origin/Host comparison for Server Actions; this is the same rule
    // applied one layer earlier and to every state-changing page request.
    if (!isSafeMethod(request.method)) {
      const pageOrigin = request.origin ?? originFromReferer(request.referer);
      if (!isAllowedOrigin(pageOrigin, policy)) {
        return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.OriginNotAllowed };
      }
    }

    return {
      kind: 'allow',
      setSessionCookie: !compareTokens(policy.token, request.cookieToken),
    };
  }

  // 4. API surface — the token is mandatory.
  if (!authenticated) {
    return { kind: 'deny', status: HTTP_UNAUTHORIZED, reason: DENY_REASON.MissingCredential };
  }

  // 5. Fetch metadata. A SameSite cookie is scoped to the registrable domain
  //    and ignores the port, so http://localhost:8080 is "same-site" and does
  //    receive the cookie. Only this check rejects it.
  if (
    request.secFetchSite &&
    !(SAME_ORIGIN_FETCH_SITES as readonly string[]).includes(request.secFetchSite.toLowerCase())
  ) {
    return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.CrossSiteRequest };
  }

  // 6. CSRF. Ambient credentials (the cookie) are attached by the browser, so
  //    a state-changing request must also prove which document issued it. A
  //    header credential cannot be set cross-origin without a preflight the
  //    daemon never answers, so header-authenticated clients are exempt.
  if (!isSafeMethod(request.method) && !usesHeaderCredential(request, policy, compareTokens)) {
    const origin = request.origin ?? originFromReferer(request.referer);
    if (!isAllowedOrigin(origin, policy)) {
      return { kind: 'deny', status: HTTP_FORBIDDEN, reason: DENY_REASON.OriginNotAllowed };
    }
  }

  return { kind: 'allow', setSessionCookie: false };
}

/**
 * Length-checked comparison used when no constant-time comparator is passed.
 * Production callers inject the `timingSafeEqual`-backed one.
 */
function defaultCompareTokens(expected: string, candidate: string | null | undefined): boolean {
  if (!expected || !candidate) return false;
  if (expected.length !== candidate.length) return false;

  let difference = 0;
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ candidate.charCodeAt(i);
  }
  return difference === 0;
}
