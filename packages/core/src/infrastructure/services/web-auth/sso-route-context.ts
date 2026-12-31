/**
 * What the web SSO routes need from the configuration (spec 156): absolute
 * URLs on the public origin, the registered redirect URI and the cookie
 * descriptors — so cookie names and attributes are decided here, in one
 * place with the proxy, and never in a route.
 *
 * Imported by the web bundle: keep relative imports extensionless.
 */

import { currentSsoConfig } from './current-sso-config';
import { AUTH_DENIED_PAGE, AUTH_ERROR_PAGE } from './request-guard-constants';
import type { SsoEnv } from './sso-config';
import {
  flowCookieName,
  flowCookieOptions,
  sessionCookieName,
  sessionCookieOptions,
  type SsoCookieOptions,
} from './sso-session';

/** Max-Age that tells the browser to drop a cookie now. */
const EXPIRE_NOW = 0;

export interface SsoCookie {
  name: string;
  options: SsoCookieOptions;
}

export interface SsoRouteContext {
  /** The registered redirect URI; the token exchange must name it exactly. */
  redirectUri: string;
  sessionCookieName: string;
  /** Absolute URL on the public origin for a same-origin path. */
  url(path: string): string;
  deniedUrl: string;
  errorUrl: string;
  sessionCookie(maxAgeSeconds: number): SsoCookie;
  clearedSessionCookie: SsoCookie;
  flowCookie: SsoCookie;
  clearedFlowCookie: SsoCookie;
}

/** null when SSO is off; throws when it is misconfigured. */
export function readSsoRouteContext(env: SsoEnv = process.env): SsoRouteContext | null {
  const config = currentSsoConfig(env);
  if (!config) return null;
  const { publicOrigin, redirectUri, secureCookies: secure } = config;
  const url = (path: string) => `${publicOrigin}${path}`;
  const session = sessionCookieName(secure);
  const flow = flowCookieName(secure);

  return {
    redirectUri,
    sessionCookieName: session,
    url,
    deniedUrl: url(AUTH_DENIED_PAGE),
    errorUrl: url(AUTH_ERROR_PAGE),
    sessionCookie: (maxAge) => ({ name: session, options: sessionCookieOptions(secure, maxAge) }),
    clearedSessionCookie: { name: session, options: sessionCookieOptions(secure, EXPIRE_NOW) },
    flowCookie: { name: flow, options: flowCookieOptions(secure) },
    clearedFlowCookie: {
      name: flow,
      options: { ...flowCookieOptions(secure), maxAge: EXPIRE_NOW },
    },
  };
}
