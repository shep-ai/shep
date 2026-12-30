/**
 * Control-center request guard with OpenID Connect single sign-on on (spec 156).
 *
 * A browser proves who it is with the sealed SSO session cookie. The install
 * token still works, but only as a header credential (`Authorization: Bearer`
 * or `x-shep-token`) for API, A2A and script clients: the `?token=` bootstrap
 * and the raw-token `shep_session` cookie never authenticate, because off
 * loopback they would hand full control to whoever holds a leaked URL.
 *
 * Called by `evaluateRequest` after the webhook exemption and the Host check,
 * which apply unchanged. Pure.
 */

import { safeReturnPath } from '../../../domain/shared/sso-return-path';
import {
  API_PATH_PREFIX,
  AUTH_LOGIN_PATH,
  AUTH_PUBLIC_PAGES,
  DENY_REASON,
  HTTP_UNAUTHORIZED,
  RETURN_TO_PARAM,
  type GuardDecision,
  type GuardPolicy,
  type GuardRequest,
  type SsoGuardPolicy,
  type TokenComparator,
} from './request-guard-constants';
import {
  crossSiteDenial,
  isSafeMethod,
  originDenial,
  usesHeaderCredential,
} from './request-guard-checks';
import { SSO_CALLBACK_PATH } from './sso-config';

const UNAUTHORIZED: GuardDecision = {
  kind: 'deny',
  status: HTTP_UNAUTHORIZED,
  reason: DENY_REASON.MissingCredential,
};

/** GET-only routes that start or finish a sign-in, before any session exists. */
const SIGN_IN_ROUTES: readonly string[] = [AUTH_LOGIN_PATH, SSO_CALLBACK_PATH];

function matches(pathname: string, paths: readonly string[]): boolean {
  return paths.some((path) => pathname === path || pathname === `${path}/`);
}

function loginLocation(request: GuardRequest, sso: SsoGuardPolicy): string {
  const returnTo = safeReturnPath(`${request.pathname}${request.search ?? ''}`);
  return `${sso.publicOrigin}${AUTH_LOGIN_PATH}?${RETURN_TO_PARAM}=${encodeURIComponent(returnTo)}`;
}

export function evaluateSsoRequest(
  request: GuardRequest,
  policy: GuardPolicy,
  sso: SsoGuardPolicy,
  compareTokens: TokenComparator
): GuardDecision {
  const safe = isSafeMethod(request.method);
  const clearLegacyCookie = Boolean(request.cookieToken);

  // The sign-in routes and the denied/error pages must work without a
  // session (the provider's redirect back is a cross-site navigation), so
  // they skip the credential and Sec-Fetch-Site checks — for GET only.
  if (
    safe &&
    (matches(request.pathname, SIGN_IN_ROUTES) || matches(request.pathname, AUTH_PUBLIC_PAGES))
  ) {
    return { kind: 'allow', setSessionCookie: false, clearLegacyCookie };
  }

  const headerCredential = usesHeaderCredential(request, policy, compareTokens);
  const authenticated = headerCredential || sso.verifySession(request.ssoCookie ?? null);
  const isApi = request.pathname.startsWith(API_PATH_PREFIX);

  if (!authenticated) {
    // A page navigation goes to sign-in; anything a script made (API, server
    // action, WebSocket) gets a plain 401 it can act on.
    if (!isApi && safe) {
      return { kind: 'redirect', location: loginLocation(request, sso), clearLegacyCookie };
    }
    return UNAUTHORIZED;
  }

  if (isApi) {
    const crossSite = crossSiteDenial(request);
    if (crossSite) return crossSite;
  }

  // CSRF: the session cookie is ambient, so a state-changing request must
  // also prove which document issued it. A header credential cannot be set
  // cross-origin without a preflight the daemon never answers.
  if (!safe && !headerCredential) {
    const originDenied = originDenial(request, policy);
    if (originDenied) return originDenied;
  }

  return { kind: 'allow', setSessionCookie: false, clearLegacyCookie };
}
