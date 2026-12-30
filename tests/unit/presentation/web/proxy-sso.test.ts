// @vitest-environment node

/**
 * Unit tests — Next.js proxy wiring with single sign-on on (spec 156).
 *
 * The guard's SSO decisions are covered in request-guard-sso.test.ts; this
 * proves the proxy reads the sealed session cookie, turns a redirect
 * decision into a real redirect, drops the raw-token cookie, and fails closed
 * (503) on a broken configuration.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { SESSION_COOKIE_NAME, TOKEN_QUERY_PARAM, WEB_PORT_ENV } from '@/lib/request-guard';
import { sealSession } from '@shepai/core/infrastructure/services/web-auth/sso-session';

const TOKEN = 'f'.repeat(64);
const PORT = 4050;
const ORIGIN = `http://localhost:${PORT}`;
const SSO_COOKIE = 'shep_sso';
const SSO_ENV = {
  SHEP_OIDC_ISSUER: 'https://id.example.com',
  SHEP_OIDC_CLIENT_ID: 'shep',
  SHEP_PUBLIC_URL: ORIGIN,
};

vi.mock(
  '@shepai/core/infrastructure/services/web-auth/web-auth-token.service',
  async (): Promise<Record<string, unknown>> => {
    const actual = await vi.importActual<Record<string, unknown>>(
      '@shepai/core/infrastructure/services/web-auth/web-auth-token.service'
    );
    return { ...actual, getOrCreateWebAuthToken: () => TOKEN };
  }
);

function get(path: string, cookie?: string): NextRequest {
  const headers = new Headers({ host: `localhost:${PORT}` });
  if (cookie) headers.set('cookie', cookie);
  return new NextRequest(`${ORIGIN}${path}`, { headers });
}

function validSession(): string {
  return sealSession({ subject: 'alice', name: 'Alice' }, 3600, Math.floor(Date.now() / 1000));
}

describe('control-center proxy with SSO on', () => {
  let proxy: (request: NextRequest) => Response;
  let shepHome: string;

  beforeEach(async () => {
    shepHome = mkdtempSync(join(tmpdir(), 'shep-proxy-sso-'));
    vi.stubEnv('SHEP_HOME', shepHome);
    vi.stubEnv(WEB_PORT_ENV, String(PORT));
    for (const [name, value] of Object.entries(SSO_ENV)) vi.stubEnv(name, value);
    vi.resetModules();
    proxy = (await import('../../../../src/presentation/web/proxy.js')).proxy;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(shepHome, { recursive: true, force: true });
  });

  it('sends a page request without a session to sign-in, keeping the path', () => {
    const response = proxy(get('/features?tab=1'));

    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(
      `${ORIGIN}/api/auth/login?returnTo=${encodeURIComponent('/features?tab=1')}`
    );
  });

  it('never treats ?token= as a browser login', () => {
    const response = proxy(get(`/?${TOKEN_QUERY_PARAM}=${TOKEN}`));

    expect(response.headers.get('location')).toContain('/api/auth/login');
    expect(response.headers.get('set-cookie') ?? '').not.toContain(`${SESSION_COOKIE_NAME}=`);
  });

  it('answers an API call without a session with 401', () => {
    expect(proxy(get('/api/features')).status).toBe(401);
  });

  it('lets a valid session through and drops a raw-token session cookie', () => {
    const response = proxy(
      get('/features', `${SSO_COOKIE}=${validSession()}; ${SESSION_COOKIE_NAME}=${TOKEN}`)
    );

    expect(response.status).toBe(200);
    const cleared = response.headers.getSetCookie().find((h) => h.startsWith(SESSION_COOKIE_NAME));
    expect(cleared?.toLowerCase()).toMatch(/expires=thu, 01 jan 1970|max-age=0/);
  });

  it('fails closed with 503 on a broken SSO configuration', async () => {
    vi.stubEnv('SHEP_OIDC_CLIENT_ID', undefined);
    vi.resetModules();
    const broken = (await import('../../../../src/presentation/web/proxy.js')).proxy;

    expect(broken(get('/features')).status).toBe(503);
  });
});
