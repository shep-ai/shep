// @vitest-environment node

/**
 * Unit tests — request guard with OpenID Connect single sign-on on (spec 156).
 *
 * With SSO on, a browser proves who it is with the sealed SSO session cookie;
 * the install token is accepted only as a header credential (API, A2A,
 * scripts). The `?token=` bootstrap and the raw-token `shep_session` cookie
 * never authenticate. Host, Origin and Sec-Fetch-Site checks are unchanged.
 * The SSO-off behaviour is pinned by `request-guard.test.ts`, which runs
 * unchanged.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AUTH_LOGIN_PATH,
  DENY_REASON,
  evaluateRequest,
  type GuardPolicy,
  type GuardRequest,
} from '@/lib/request-guard';
import { readGuardPolicy } from '@shepai/core/infrastructure/services/web-auth/guard-policy';
import {
  OIDC_ENV,
  PUBLIC_URL_ENV,
  SSO_CALLBACK_PATH,
} from '@shepai/core/infrastructure/services/web-auth/sso-config';

const TOKEN = 'a'.repeat(64);
const PORT = 4050;
const PUBLIC_HOST = 'box1.example.com';
const PUBLIC_ORIGIN = `https://${PUBLIC_HOST}`;
const VALID_SESSION = 'sealed-session';
const SESSION_COOKIE = '__Host-shep_sso';

const POLICY: GuardPolicy = {
  token: TOKEN,
  port: PORT,
  extraHosts: [PUBLIC_HOST],
  requireTokenForPages: false,
  sso: {
    publicOrigin: PUBLIC_ORIGIN,
    sessionCookieName: SESSION_COOKIE,
    verifySession: (cookie) => cookie === VALID_SESSION,
  },
};

function request(overrides: Partial<GuardRequest> = {}): GuardRequest {
  return {
    method: 'GET',
    pathname: '/features',
    search: '',
    host: PUBLIC_HOST,
    origin: null,
    referer: null,
    secFetchSite: 'same-origin',
    authorization: null,
    headerToken: null,
    cookieToken: null,
    queryToken: null,
    ssoCookie: null,
    ...overrides,
  };
}

const signedIn = (overrides: Partial<GuardRequest> = {}) =>
  request({ ssoCookie: VALID_SESSION, ...overrides });

const loginRedirect = (returnTo: string) =>
  `${PUBLIC_ORIGIN}${AUTH_LOGIN_PATH}?returnTo=${encodeURIComponent(returnTo)}`;

const ALLOW = { kind: 'allow', setSessionCookie: false };
const UNAUTHORIZED = { kind: 'deny', status: 401, reason: DENY_REASON.MissingCredential };
const FORBIDDEN_ORIGIN = { kind: 'deny', status: 403, reason: DENY_REASON.OriginNotAllowed };

describe('request guard with SSO — pages', () => {
  it.each([
    ['GET', '/features', '?tab=plan', '/features?tab=plan'],
    ['HEAD', '/', '', '/'],
    ['GET', '//evil.example', '', '/'],
  ])('redirects an unauthenticated %s %s%s to sign-in', (method, pathname, search, returnTo) => {
    expect(evaluateRequest(request({ method, pathname, search }), POLICY)).toEqual({
      kind: 'redirect',
      location: loginRedirect(returnTo),
      clearLegacyCookie: false,
    });
  });

  it('serves a page to a valid session', () => {
    expect(evaluateRequest(signedIn(), POLICY)).toMatchObject(ALLOW);
  });

  it('serves a page to a header token (scripts, A2A clients)', () => {
    expect(evaluateRequest(request({ headerToken: TOKEN }), POLICY)).toMatchObject(ALLOW);
    expect(evaluateRequest(request({ authorization: `Bearer ${TOKEN}` }), POLICY)).toMatchObject(
      ALLOW
    );
  });

  it('does not let ?token= sign a browser in', () => {
    expect(evaluateRequest(request({ queryToken: TOKEN }), POLICY)).toMatchObject({
      kind: 'redirect',
    });
  });

  it('does not accept the raw-token shep_session cookie, and asks to clear it', () => {
    expect(evaluateRequest(request({ cookieToken: TOKEN }), POLICY)).toEqual({
      kind: 'redirect',
      location: loginRedirect('/features'),
      clearLegacyCookie: true,
    });
    expect(evaluateRequest(signedIn({ cookieToken: TOKEN }), POLICY)).toEqual({
      ...ALLOW,
      clearLegacyCookie: true,
    });
  });

  it('never hands out the install token as a cookie', () => {
    const decision = evaluateRequest(signedIn(), POLICY);
    expect(decision).toMatchObject({ setSessionCookie: false });
  });

  it('answers an unauthenticated page POST (server action) with 401, not a redirect', () => {
    expect(evaluateRequest(request({ method: 'POST', origin: PUBLIC_ORIGIN }), POLICY)).toEqual(
      UNAUTHORIZED
    );
  });

  it('applies the Origin check to an authenticated page POST', () => {
    expect(
      evaluateRequest(signedIn({ method: 'POST', origin: PUBLIC_ORIGIN }), POLICY)
    ).toMatchObject(ALLOW);
    expect(
      evaluateRequest(signedIn({ method: 'POST', origin: 'https://evil.example' }), POLICY)
    ).toEqual(FORBIDDEN_ORIGIN);
  });

  it.each(['/auth/denied', '/auth/error'])('serves %s without a session (GET only)', (pathname) => {
    expect(evaluateRequest(request({ pathname }), POLICY)).toMatchObject(ALLOW);
    expect(
      evaluateRequest(request({ pathname, method: 'POST', origin: PUBLIC_ORIGIN }), POLICY)
    ).toEqual(UNAUTHORIZED);
  });
});

describe('request guard with SSO — API', () => {
  it.each([
    ['no credential', {}],
    ['a query token', { queryToken: TOKEN }],
    ['the raw-token cookie', { cookieToken: TOKEN }],
    ['a forged session', { ssoCookie: 'forged' }],
  ])('answers 401 to %s', (_name, overrides) => {
    expect(
      evaluateRequest(request({ pathname: '/api/tools', ...overrides }), POLICY)
    ).toMatchObject(UNAUTHORIZED);
  });

  it('serves a session from the same origin', () => {
    expect(evaluateRequest(signedIn({ pathname: '/api/tools' }), POLICY)).toMatchObject(ALLOW);
  });

  it('refuses a cross-site request that carries the session', () => {
    expect(
      evaluateRequest(signedIn({ pathname: '/api/tools', secFetchSite: 'same-site' }), POLICY)
    ).toEqual({ kind: 'deny', status: 403, reason: DENY_REASON.CrossSiteRequest });
  });

  it('requires an allowed Origin for a session POST', () => {
    const post = { pathname: '/api/features', method: 'POST' };
    expect(evaluateRequest(signedIn(post), POLICY)).toEqual(FORBIDDEN_ORIGIN);
    expect(evaluateRequest(signedIn({ ...post, origin: PUBLIC_ORIGIN }), POLICY)).toMatchObject(
      ALLOW
    );
  });

  it('exempts header-token POSTs from the Origin check (server-to-server)', () => {
    expect(
      evaluateRequest(
        request({ pathname: '/api/a2a', method: 'POST', authorization: `Bearer ${TOKEN}` }),
        POLICY
      )
    ).toMatchObject(ALLOW);
  });
});

describe('request guard with SSO — sign-in routes', () => {
  it.each([AUTH_LOGIN_PATH, SSO_CALLBACK_PATH])(
    'lets an unauthenticated, cross-site GET reach %s',
    (pathname) => {
      expect(
        evaluateRequest(request({ pathname, secFetchSite: 'cross-site' }), POLICY)
      ).toMatchObject(ALLOW);
    }
  );

  it('still applies the Host check to the sign-in routes', () => {
    expect(
      evaluateRequest(request({ pathname: AUTH_LOGIN_PATH, host: 'evil.example' }), POLICY)
    ).toEqual({ kind: 'deny', status: 403, reason: DENY_REASON.HostNotAllowed });
  });

  it('requires a session and an allowed Origin to sign out', () => {
    const logout = { pathname: '/api/auth/logout', method: 'POST' };
    expect(evaluateRequest(request({ ...logout, origin: PUBLIC_ORIGIN }), POLICY)).toEqual(
      UNAUTHORIZED
    );
    expect(evaluateRequest(signedIn(logout), POLICY)).toEqual(FORBIDDEN_ORIGIN);
    expect(evaluateRequest(signedIn({ ...logout, origin: PUBLIC_ORIGIN }), POLICY)).toMatchObject(
      ALLOW
    );
  });

  it('leaves externally authenticated webhooks unchanged', () => {
    expect(
      evaluateRequest(
        request({ pathname: '/api/webhooks/github', method: 'POST', host: 'tunnel.example' }),
        POLICY
      )
    ).toMatchObject(ALLOW);
  });

  it('keeps loopback access working', () => {
    expect(evaluateRequest(signedIn({ host: `localhost:${PORT}` }), POLICY)).toMatchObject(ALLOW);
  });
});

describe('readGuardPolicy with SSO', () => {
  let shepHome: string;
  let previousShepHome: string | undefined;

  beforeEach(() => {
    previousShepHome = process.env.SHEP_HOME;
    shepHome = mkdtempSync(join(tmpdir(), 'shep-guard-sso-'));
    process.env.SHEP_HOME = shepHome;
  });

  afterEach(() => {
    if (previousShepHome === undefined) delete process.env.SHEP_HOME;
    else process.env.SHEP_HOME = previousShepHome;
    rmSync(shepHome, { recursive: true, force: true });
  });

  const SSO_ENV = {
    [OIDC_ENV.Issuer]: 'https://id.example.com',
    [OIDC_ENV.ClientId]: 'shep',
    [PUBLIC_URL_ENV]: `${PUBLIC_ORIGIN}:8443`,
  };

  it('has no SSO policy when SSO is not configured', () => {
    expect(readGuardPolicy({} as NodeJS.ProcessEnv).sso).toBeNull();
  });

  it('enables SSO and allows the public host when configured', () => {
    const policy = readGuardPolicy(SSO_ENV);
    expect(policy.sso?.publicOrigin).toBe(`${PUBLIC_ORIGIN}:8443`);
    expect(policy.sso?.sessionCookieName).toBe(SESSION_COOKIE);
    expect(policy.extraHosts).toContain(`${PUBLIC_HOST}:8443`);
    expect(policy.sso?.verifySession('forged')).toBe(false);
  });

  it('fails closed on a partial configuration, naming the problem', () => {
    expect(() => readGuardPolicy({ [OIDC_ENV.Issuer]: 'https://id.example.com' })).toThrow(
      OIDC_ENV.ClientId
    );
  });
});
