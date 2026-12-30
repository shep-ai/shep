// @vitest-environment node

/**
 * Web SSO auth routes (spec 156): thin adapters over the web-SSO use cases.
 * The cookie attributes are the real ones from core, asserted against the
 * research decisions (Lax, httpOnly, __Host- on https, flow cookie Path and
 * Max-Age), so the env is stubbed instead of the cookie helpers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { SsoSignInOutcome } from '@shepai/core/domain/generated/output';

const begin = { execute: vi.fn() };
const complete = { execute: vi.fn() };
const signOut = { execute: vi.fn() };
vi.mock('@/lib/server-container', () => ({
  resolve: (token: string) => {
    const useCases: Record<string, unknown> = {
      BeginSsoSignInUseCase: begin,
      CompleteSsoSignInUseCase: complete,
      SignOutSsoUseCase: signOut,
    };
    if (!(token in useCases)) throw new Error(`Unknown token: ${token}`);
    return useCases[token];
  },
}));

const { GET: login } = await import(
  '../../../../../src/presentation/web/app/api/auth/login/route.js'
);
const { GET: callback } = await import(
  '../../../../../src/presentation/web/app/api/auth/callback/route.js'
);
const { POST: logout } = await import(
  '../../../../../src/presentation/web/app/api/auth/logout/route.js'
);

const PUBLIC = 'https://shep.example.com';
const INTERNAL = 'http://localhost:4050';
const SSO_ENV = ['SHEP_OIDC_ISSUER', 'SHEP_OIDC_CLIENT_ID', 'SHEP_PUBLIC_URL'];
const FLOW_COOKIE = '__Secure-shep_sso_flow';
const SESSION_COOKIE = '__Host-shep_sso';

function ssoOn(): void {
  vi.stubEnv('SHEP_OIDC_ISSUER', 'https://id.example.com');
  vi.stubEnv('SHEP_OIDC_CLIENT_ID', 'shep');
  vi.stubEnv('SHEP_PUBLIC_URL', PUBLIC);
}

function request(path: string, init: { method?: string; cookie?: string } = {}): NextRequest {
  return new NextRequest(`${INTERNAL}${path}`, {
    method: init.method ?? 'GET',
    headers: init.cookie ? { cookie: init.cookie } : {},
  });
}

/** The Set-Cookie header for `name`, split into lower-cased attributes. */
function setCookie(response: Response, name: string): string[] {
  const header = response.headers.getSetCookie().find((h) => h.startsWith(`${name}=`));
  expect(header, `Set-Cookie for ${name}`).toBeDefined();
  return (header ?? '').split(';').map((part) => part.trim().toLowerCase());
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const name of SSO_ENV) vi.stubEnv(name, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('auth routes with SSO off', () => {
  it('answer 404 and never reach a use case', async () => {
    expect((await login(request('/api/auth/login'))).status).toBe(404);
    expect((await callback(request('/api/auth/callback?code=c&state=s'))).status).toBe(404);
    expect((await logout()).status).toBe(404);
    expect(begin.execute).not.toHaveBeenCalled();
    expect(complete.execute).not.toHaveBeenCalled();
    expect(signOut.execute).not.toHaveBeenCalled();
  });
});

describe('GET /api/auth/login', () => {
  beforeEach(ssoOn);

  it('redirects to the provider and sets the flow cookie for the callback only', async () => {
    begin.execute.mockResolvedValue({
      enabled: true,
      authorizationUrl: 'https://id.example.com/auth?state=s',
      flowToken: 'sealed-flow',
      flowMaxAgeSeconds: 600,
    });

    const response = await login(request('/api/auth/login?returnTo=%2Ffeatures%3Ftab%3D1'));

    expect(begin.execute).toHaveBeenCalledWith('/features?tab=1');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://id.example.com/auth?state=s');
    const cookie = setCookie(response, FLOW_COOKIE);
    expect(cookie[0]).toBe(`${FLOW_COOKIE.toLowerCase()}=sealed-flow`);
    expect(cookie).toEqual(
      expect.arrayContaining([
        'path=/api/auth/callback',
        'max-age=600',
        'httponly',
        'secure',
        'samesite=lax',
      ])
    );
  });

  it('sends the browser to the error page when the provider is unreachable', async () => {
    begin.execute.mockRejectedValue(new Error('discovery failed'));

    const response = await login(request('/api/auth/login'));

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${PUBLIC}/auth/error`);
  });
});

describe('GET /api/auth/callback', () => {
  beforeEach(ssoOn);

  const CALLBACK = '/api/auth/callback?code=c&state=s';

  it('redeems against the registered redirect URI, not the internal URL', async () => {
    complete.execute.mockResolvedValue({ enabled: true, outcome: SsoSignInOutcome.Failed });

    await callback(request(CALLBACK, { cookie: `${FLOW_COOKIE}=sealed-flow` }));

    expect(complete.execute).toHaveBeenCalledWith({
      callbackUrl: `${PUBLIC}${CALLBACK}`,
      flowToken: 'sealed-flow',
    });
  });

  it('signs in: session cookie on the public origin, flow cookie cleared', async () => {
    complete.execute.mockResolvedValue({
      enabled: true,
      outcome: SsoSignInOutcome.Succeeded,
      sessionToken: 'sealed-session',
      sessionMaxAgeSeconds: 43200,
      returnTo: '/features?tab=1',
    });

    const response = await callback(request(CALLBACK, { cookie: `${FLOW_COOKIE}=sealed-flow` }));

    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`${PUBLIC}/features?tab=1`);
    const session = setCookie(response, SESSION_COOKIE);
    expect(session[0]).toBe(`${SESSION_COOKIE.toLowerCase()}=sealed-session`);
    expect(session).toEqual(
      expect.arrayContaining(['path=/', 'max-age=43200', 'httponly', 'secure', 'samesite=lax'])
    );
    expect(session.some((part) => part.startsWith('domain='))).toBe(false);
    expect(setCookie(response, FLOW_COOKIE)).toEqual(
      expect.arrayContaining(['path=/api/auth/callback', 'max-age=0'])
    );
  });

  it('sends a user outside the required group to the denied page, without a session', async () => {
    complete.execute.mockResolvedValue({ enabled: true, outcome: SsoSignInOutcome.DeniedGroup });

    const response = await callback(request(CALLBACK));

    expect(response.headers.get('location')).toBe(`${PUBLIC}/auth/denied`);
    expect(response.headers.getSetCookie().some((h) => h.startsWith(SESSION_COOKIE))).toBe(false);
    expect(setCookie(response, FLOW_COOKIE)).toContain('max-age=0');
  });

  it('sends a failed sign-in to the error page', async () => {
    complete.execute.mockResolvedValue({ enabled: true, outcome: SsoSignInOutcome.Failed });

    const response = await callback(request(CALLBACK));

    expect(response.headers.get('location')).toBe(`${PUBLIC}/auth/error`);
  });
});

describe('POST /api/auth/logout', () => {
  beforeEach(ssoOn);

  it('clears the session and continues to the provider logout', async () => {
    signOut.execute.mockResolvedValue({
      enabled: true,
      endSessionUrl: 'https://id.example.com/logout?client_id=shep',
    });

    const response = await logout();

    expect(signOut.execute).toHaveBeenCalledTimes(1);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('https://id.example.com/logout?client_id=shep');
    expect(setCookie(response, SESSION_COOKIE)).toEqual(
      expect.arrayContaining(['path=/', 'max-age=0'])
    );
  });

  it('lands on the control center when the provider has no logout endpoint', async () => {
    signOut.execute.mockResolvedValue({ enabled: true, endSessionUrl: null });

    const response = await logout();

    expect(response.headers.get('location')).toBe(`${PUBLIC}/`);
  });
});
