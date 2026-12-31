/**
 * Control-center request guard: constants and types, shared by the policy
 * (`request-guard.ts`), its host checks and the SSO branch. See
 * `request-guard.ts` for the threat model.
 */

/** Name of the httpOnly, SameSite=Strict session cookie. */
export const SESSION_COOKIE_NAME = 'shep_session';

/** Header a non-browser client may use instead of `Authorization: Bearer`. */
export const TOKEN_HEADER_NAME = 'x-shep-token';

/** Query parameter accepted on page requests to bootstrap a session. */
export const TOKEN_QUERY_PARAM = 'token';

/** Prefix of the `Authorization` header value this guard understands. */
export const BEARER_PREFIX = 'Bearer ';

/** Every request below this prefix is part of the JSON/SSE API surface. */
export const API_PATH_PREFIX = '/api/';

/**
 * Routes that authenticate their callers themselves and are reached from
 * outside the machine (through the Cloudflare tunnel), so neither the session
 * token nor the loopback Host check can apply to them:
 *
 *  - GitHub verifies `x-hub-signature-256` (HMAC-SHA256 over the raw body).
 *  - WhatsApp Cloud API verifies `x-hub-signature-256` against the app secret,
 *    and its GET is Meta's verify-token handshake.
 *  - Feedback (spec 127) and alerts (spec 129) verify a per-space intake key
 *    (a bearer token compared by its SHA-256 hash).
 */
export const EXTERNALLY_AUTHENTICATED_PATHS = [
  '/api/webhooks/github',
  '/api/whatsapp/webhook',
  '/api/feedback',
  '/api/alerts',
] as const;

/** Methods that must not change state, and so need no CSRF protection. */
export const SAFE_METHODS = ['GET', 'HEAD', 'OPTIONS'] as const;

/** Hostnames that resolve to this machine's loopback interface. */
export const LOOPBACK_HOSTNAMES = ['localhost', '127.0.0.1', '::1'] as const;

/** `Sec-Fetch-Site` values that mean "not a cross-document request". */
export const SAME_ORIGIN_FETCH_SITES = ['same-origin', 'none'] as const;

/** Default port assumed when a Host header carries no explicit port. */
export const DEFAULT_HTTP_PORT = 80;

/** Environment variable holding extra Host values (reverse-proxy setups). */
export const ALLOWED_HOSTS_ENV = 'SHEP_ALLOWED_HOSTS';

/** Environment variable holding the port the daemon actually listens on. */
export const WEB_PORT_ENV = 'SHEP_WEB_PORT';

/** Environment variable that additionally gates HTML page requests. */
export const REQUIRE_TOKEN_FOR_PAGES_ENV = 'SHEP_WEB_REQUIRE_TOKEN';

/** Value that turns an opt-in environment flag on. */
export const ENV_FLAG_ON = '1';

export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;

/** Machine-readable denial reasons, surfaced in the response body. */
export const DENY_REASON = {
  HostNotAllowed: 'host_not_allowed',
  MissingCredential: 'missing_or_invalid_token',
  CrossSiteRequest: 'cross_site_request',
  OriginNotAllowed: 'origin_not_allowed',
} as const;

export type DenyReason = (typeof DENY_REASON)[keyof typeof DENY_REASON];

/** The parts of an incoming request the policy looks at. */
export interface GuardRequest {
  method: string;
  pathname: string;
  host: string | null;
  origin: string | null;
  referer: string | null;
  secFetchSite: string | null;
  authorization: string | null;
  headerToken: string | null;
  cookieToken: string | null;
  queryToken: string | null;
  /** Query string including `?` (or empty); used for the sign-in return path. */
  search?: string | null;
  /** The sealed single sign-on session cookie, when SSO is on (spec 156). */
  ssoCookie?: string | null;
}

/** Single sign-on part of the policy (spec 156); absent when SSO is off. */
export interface SsoGuardPolicy {
  /** Origin of SHEP_PUBLIC_URL, where the browser is sent to sign in. */
  publicOrigin: string;
  /** Name of the session cookie the adapters must read into `ssoCookie`. */
  sessionCookieName: string;
  /** Whether a sealed session cookie is genuine, current and unexpired. */
  verifySession: (cookie: string | null) => boolean;
}

/** Starts an OpenID Connect sign-in; reachable without a session. */
export const AUTH_LOGIN_PATH = '/api/auth/login';

/** Ends the SSO session (POST); needs a session and an allowed Origin. */
export const AUTH_LOGOUT_PATH = '/api/auth/logout';

/** Page shown when the provider signed the user in but the required group is missing. */
export const AUTH_DENIED_PAGE = '/auth/denied';

/** Page shown when a sign-in attempt fails (provider down, forged or expired callback). */
export const AUTH_ERROR_PAGE = '/auth/error';

/** Pages reachable without a session (GET only). */
export const AUTH_PUBLIC_PAGES = [AUTH_DENIED_PAGE, AUTH_ERROR_PAGE] as const;

/** Query parameter carrying the path to return to after signing in. */
export const RETURN_TO_PARAM = 'returnTo';

/** Everything the policy needs to know about this installation. */
export interface GuardPolicy {
  /** The per-install token from SHEP_HOME. */
  token: string;
  /** Port the daemon listens on, or null when it could not be determined. */
  port: number | null;
  /** Extra Host values an operator allowed (e.g. a reverse proxy). */
  extraHosts: string[];
  /** When true, HTML pages also require the token (no cookie bootstrap). */
  requireTokenForPages: boolean;
  /** Single sign-on, or null/absent when SSO is not configured. */
  sso?: SsoGuardPolicy | null;
}

export type GuardDecision =
  | {
      kind: 'allow';
      setSessionCookie: boolean;
      /** SSO on and the raw-token `shep_session` cookie was sent: clear it. */
      clearLegacyCookie?: boolean;
    }
  | { kind: 'redirect'; location: string; clearLegacyCookie: boolean }
  | { kind: 'deny'; status: number; reason: DenyReason };

/** Constant-time string compare; see `web-auth-token.service.ts`. */
export type TokenComparator = (expected: string, candidate: string | null | undefined) => boolean;
