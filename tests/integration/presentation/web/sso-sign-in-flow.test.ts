/**
 * Integration test — the whole control-center sign-in flow (spec 156).
 *
 * A live OpenID Connect provider (panva's oidc-provider, in-process on
 * loopback), the real Next.js proxy, the real auth route handlers, the real
 * DI registration and use cases. A cookie jar stands in for the browser:
 * each request goes through the proxy first, and only a request the proxy
 * passes reaches a route handler (other pages and APIs answer a stub 200).
 */

import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { container as rootContainer } from 'tsyringe';
import { NextRequest } from 'next/server';
import { SsoSignInOutcome, TelemetryEvent } from '@/domain/generated/output.js';
import { registerWebSso } from '@/infrastructure/di/modules/register-web-sso.js';
import { readGuardPolicy } from '@/infrastructure/services/web-auth/guard-policy.js';
import { TOKEN_HEADER_NAME } from '@/infrastructure/services/web-auth/request-guard.js';
import {
  evaluateUpgradeRequest,
  guardRequestFromUpgrade,
} from '@/infrastructure/services/web-auth/upgrade-guard.js';
import {
  getOrCreateWebAuthToken,
  timingSafeTokenEquals,
} from '@/infrastructure/services/web-auth/web-auth-token.service.js';
import { proxy } from '@/presentation/web/proxy.js';
import { GET as loginRoute } from '@/app/api/auth/login/route.js';
import { GET as callbackRoute } from '@/app/api/auth/callback/route.js';
import { POST as logoutRoute } from '@/app/api/auth/logout/route.js';
import { CookieJar } from '../../../helpers/oidc/cookie-jar.js';
import {
  startTestOidcProvider,
  type TestOidcProvider,
} from '../../../helpers/oidc/test-oidc-provider.js';

const PORT = 4050;
const BASE = `http://localhost:${PORT}`;
const CLIENT_ID = 'shep-control-center';
const SESSION_COOKIE = 'shep_sso';
const GROUP = 'shep-admins';
const DEEP_LINK = '/features?tab=open';
const CONTAINER_KEY = '__shepContainer';
const HOUR_MS = 3_600_000;

const ALICE = { id: 'alice', name: 'Alice Admin', groups: [GROUP] };
const BOB = { id: 'bob', name: 'Bob Builder', groups: [GROUP], groupsOnlyInUserInfo: true };
const CAROL = { id: 'carol', name: 'Carol Contractor', groups: ['contractors'] };

type Handler = (request: NextRequest) => Response | Promise<Response>;
const ROUTES: Record<string, Partial<Record<string, Handler>>> = {
  '/api/auth/login': { GET: loginRoute },
  '/api/auth/callback': { GET: callbackRoute },
  '/api/auth/logout': { POST: () => logoutRoute() },
};

interface SendOptions {
  method?: string;
  headers?: Record<string, string>;
  /** Send no cookies (a script, not the browser). */
  anonymous?: boolean;
}

describe('control-center SSO sign-in flow (live provider)', () => {
  let op: TestOidcProvider;
  let shepHome: string;
  let jar: CookieJar;
  let telemetry: { record: ReturnType<typeof vi.fn> };

  /** One browser request: the proxy first, then the route (or a stub page). */
  async function send(target: string, options: SendOptions = {}): Promise<Response> {
    const url = new URL(target, BASE);
    const method = options.method ?? 'GET';
    const headers = new Headers({ host: `localhost:${PORT}`, ...options.headers });
    const cookie = options.anonymous ? '' : jar.header(url.pathname);
    if (cookie) headers.set('cookie', cookie);

    const guarded = proxy(new NextRequest(url, { method, headers }));
    if (!options.anonymous) jar.store(guarded);
    if (guarded.headers.get('x-middleware-next') !== '1') return guarded;

    const route = ROUTES[url.pathname]?.[method];
    const response = route
      ? await route(new NextRequest(url, { method, headers }))
      : new Response(`served ${url.pathname}`, { status: 200 });
    if (!options.anonymous) jar.store(response);
    return response;
  }

  /** Follow the deep link through sign-in; returns the callback's response. */
  async function signIn(account: string, deepLink = DEEP_LINK): Promise<Response> {
    const page = await send(deepLink);
    expect(page.status).toBe(307);
    const toLogin = page.headers.get('location') ?? '';
    expect(toLogin).toBe(`${BASE}/api/auth/login?returnTo=${encodeURIComponent(deepLink)}`);

    const login = await send(toLogin);
    expect(login.status).toBe(302);
    const callbackUrl = await op.login(login.headers.get('location') ?? '', account);
    expect(callbackUrl.startsWith(`${BASE}/api/auth/callback?`)).toBe(true);
    return send(callbackUrl);
  }

  function startScenario(env: Record<string, string> = {}): void {
    const base = {
      SHEP_HOME: shepHome,
      SHEP_WEB_PORT: String(PORT),
      SHEP_OIDC_ISSUER: op.issuer,
      SHEP_OIDC_CLIENT_ID: CLIENT_ID,
      SHEP_PUBLIC_URL: BASE,
      SHEP_OIDC_SESSION_TTL_HOURS: '1',
    };
    for (const [name, value] of Object.entries({ ...base, ...env })) vi.stubEnv(name, value);

    const container = rootContainer.createChildContainer();
    telemetry = { record: vi.fn() };
    container.registerInstance('ITelemetry', telemetry);
    container.registerInstance('IClock', { now: () => new Date() });
    registerWebSso(container);
    (globalThis as Record<string, unknown>)[CONTAINER_KEY] = container;
    jar = new CookieJar();
  }

  function outcomes(): unknown[] {
    return telemetry.record.mock.calls
      .filter(([event]) => event === TelemetryEvent.WebSsoSignIn)
      .map(([, properties]) => properties);
  }

  beforeAll(async () => {
    shepHome = mkdtempSync(join(tmpdir(), 'shep-sso-flow-'));
    op = await startTestOidcProvider({
      clients: [{ clientId: CLIENT_ID, redirectUri: `${BASE}/api/auth/callback` }],
      accounts: [ALICE, BOB, CAROL],
    });
  });

  afterAll(async () => {
    await op.close();
    rmSync(shepHome, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    delete (globalThis as Record<string, unknown>)[CONTAINER_KEY];
  });

  describe('without a required group', () => {
    beforeEach(() => startScenario());

    it('signs in from a deep link and lands on it', async () => {
      const callback = await signIn(ALICE.id);

      expect(callback.status).toBe(302);
      expect(callback.headers.get('location')).toBe(`${BASE}${DEEP_LINK}`);
      expect(jar.get(SESSION_COOKIE)).toBeTruthy();
      expect(jar.header('/api/auth/callback')).not.toContain('shep_sso_flow');
      expect((await send(DEEP_LINK)).status).toBe(200);
      expect(outcomes()).toEqual([{ outcome: SsoSignInOutcome.Succeeded, groupRequired: false }]);
    });

    it('serves APIs, server actions and the WebSocket on the session cookie', async () => {
      await signIn(ALICE.id);

      expect((await send('/api/features')).status).toBe(200);
      const action = await send('/features', {
        method: 'POST',
        headers: { origin: BASE, 'sec-fetch-site': 'same-origin', 'next-action': 'abc' },
      });
      expect(action.status).toBe(200);

      const policy = readGuardPolicy();
      const upgrade = (cookie: string) =>
        evaluateUpgradeRequest(
          guardRequestFromUpgrade(
            { url: '/_next/hmr', headers: { host: `localhost:${PORT}`, origin: BASE, cookie } },
            policy.sso?.sessionCookieName ?? null
          ),
          policy,
          timingSafeTokenEquals
        );
      expect(upgrade(jar.header('/')).kind).toBe('allow');
      expect(upgrade('')).toMatchObject({ kind: 'deny', status: 401 });
    });

    it('answers an API call without a session with 401, never a redirect', async () => {
      const response = await send('/api/features');

      expect(response.status).toBe(401);
      expect(response.headers.get('location')).toBeNull();
      expect(response.headers.get('content-type')).toContain('application/json');
    });

    it('keeps the install token for scripts (header only), never for browsers', async () => {
      const token = getOrCreateWebAuthToken();

      const bearer = await send('/api/features', {
        anonymous: true,
        headers: { authorization: `Bearer ${token}` },
      });
      const header = await send('/api/features', {
        anonymous: true,
        headers: { [TOKEN_HEADER_NAME]: token },
      });
      expect(bearer.status).toBe(200);
      expect(header.status).toBe(200);

      const viaQuery = await send(`/?token=${token}`);
      expect(viaQuery.status).toBe(307);
      expect(viaQuery.headers.get('location')).toContain('/api/auth/login');
      jar.set('shep_session', token);
      expect((await send('/features')).status).toBe(307);
    });

    it('still applies the Host and Sec-Fetch-Site checks', async () => {
      await signIn(ALICE.id);

      expect((await send('/api/auth/login', { headers: { host: 'rebind.example' } })).status).toBe(
        403
      );
      const crossSite = await send('/api/features', {
        headers: { 'sec-fetch-site': 'cross-site' },
      });
      expect(crossSite.status).toBe(403);
      const foreignPost = await send('/features', {
        method: 'POST',
        headers: { origin: 'https://evil.example' },
      });
      expect(foreignPost.status).toBe(403);
    });

    it('refuses a callback whose state was tampered with, creating no session', async () => {
      await send(DEEP_LINK);
      const login = await send(`/api/auth/login?returnTo=${encodeURIComponent(DEEP_LINK)}`);
      const callbackUrl = new URL(await op.login(login.headers.get('location') ?? '', ALICE.id));
      callbackUrl.searchParams.set('state', 'forged');

      const callback = await send(callbackUrl.toString());

      expect(callback.headers.get('location')).toBe(`${BASE}/auth/error`);
      expect(jar.get(SESSION_COOKIE)).toBeUndefined();
      expect((await send('/auth/error')).status).toBe(200);
      expect(outcomes()).toEqual([{ outcome: SsoSignInOutcome.Failed, groupRequired: false }]);
    });

    it('detects a tampered session cookie', async () => {
      await signIn(ALICE.id);
      const sealed = jar.get(SESSION_COOKIE) ?? '';
      jar.set(SESSION_COOKIE, `${sealed.slice(0, -4)}AAAA`);

      expect((await send('/features')).status).toBe(307);
    });

    it('ends the session after its lifetime', async () => {
      await signIn(ALICE.id);
      expect((await send('/features')).status).toBe(200);

      vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 2 * HOUR_MS });

      expect((await send('/features')).status).toBe(307);
    });

    it('signs out: the provider logout, and the old cookie no longer works anywhere', async () => {
      await signIn(ALICE.id);
      const stolen = jar.get(SESSION_COOKIE) ?? '';

      const logout = await send('/api/auth/logout', {
        method: 'POST',
        headers: { origin: BASE, 'sec-fetch-site': 'same-origin' },
      });

      expect(logout.status).toBe(303);
      expect(logout.headers.get('location')?.startsWith(op.issuer)).toBe(true);
      expect(jar.get(SESSION_COOKIE)).toBeUndefined();
      expect((await send('/features')).status).toBe(307);
      jar.set(SESSION_COOKIE, stolen);
      expect((await send('/features')).status).toBe(307);
    });
  });

  describe('with a required group', () => {
    beforeEach(() => startScenario({ SHEP_OIDC_REQUIRED_GROUP: GROUP }));

    it('admits a member whose group is in the ID token', async () => {
      const callback = await signIn(ALICE.id);

      expect(callback.headers.get('location')).toBe(`${BASE}${DEEP_LINK}`);
      expect(outcomes()).toEqual([{ outcome: SsoSignInOutcome.Succeeded, groupRequired: true }]);
    });

    it('admits a member whose group only userinfo carries', async () => {
      const callback = await signIn(BOB.id);

      expect(callback.headers.get('location')).toBe(`${BASE}${DEEP_LINK}`);
      expect((await send(DEEP_LINK)).status).toBe(200);
    });

    it('denies a user outside the group: the denied page, no session', async () => {
      const callback = await signIn(CAROL.id);

      expect(callback.headers.get('location')).toBe(`${BASE}/auth/denied`);
      expect(jar.get(SESSION_COOKIE)).toBeUndefined();
      expect((await send('/auth/denied')).status).toBe(200);
      expect((await send(DEEP_LINK)).status).toBe(307);
      expect(outcomes()).toEqual([{ outcome: SsoSignInOutcome.DeniedGroup, groupRequired: true }]);
    });
  });

  it('records nothing about who signed in', async () => {
    startScenario({ SHEP_OIDC_REQUIRED_GROUP: GROUP });
    await signIn(ALICE.id);

    const recorded = JSON.stringify(telemetry.record.mock.calls);
    for (const secret of [ALICE.id, ALICE.name, GROUP, op.issuer, CLIENT_ID]) {
      expect(recorded).not.toContain(secret);
    }
  });
});
