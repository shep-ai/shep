/**
 * Port doubles for the web SSO use-case tests (spec 156).
 */

import { vi, type Mocked } from 'vitest';
import type { ITelemetry } from '@/application/ports/output/services/telemetry.interface.js';
import type {
  IWebSessionSealer,
  OpenedWebSession,
  WebSsoIdentity,
} from '@/application/ports/output/services/web-session-sealer.interface.js';
import type {
  IWebSsoProvider,
  WebSsoFlow,
  WebSsoUser,
} from '@/application/ports/output/services/web-sso-provider.interface.js';
import type { WebSsoConfig } from '@/application/use-cases/web-sso/web-sso-config.js';

export const FLOW: WebSsoFlow = {
  state: 'state-1',
  nonce: 'nonce-1',
  codeVerifier: 'verifier-1',
  returnTo: '/features',
};
export const FLOW_TOKEN = 'sealed-flow';
export const FLOW_TTL_SECONDS = 600;
export const SESSION_TOKEN = 'sealed-session';
export const AUTHORIZATION_URL = 'https://id.example.com/auth?state=state-1';
export const END_SESSION_URL = 'https://id.example.com/logout?client_id=shep';
export const CALLBACK_URL = 'https://shep.example.com/api/auth/callback?code=c&state=state-1';
export const SESSION_TTL_SECONDS = 3600;

export const DISABLED: WebSsoConfig = { enabled: false };

export function enabled(requiredGroup: string | null = null): WebSsoConfig {
  return {
    enabled: true,
    requiredGroup,
    groupsClaim: 'groups',
    sessionTtlSeconds: SESSION_TTL_SECONDS,
  };
}

export function user(overrides: Partial<WebSsoUser> = {}): WebSsoUser {
  return {
    subject: 'alice-sub',
    name: 'Alice',
    idTokenClaims: { sub: 'alice-sub' },
    userInfoClaims: null,
    ...overrides,
  };
}

export function fakeProvider(signedIn: WebSsoUser = user()): Mocked<IWebSsoProvider> {
  return {
    begin: vi.fn(async (returnTo: string) => ({
      authorizationUrl: AUTHORIZATION_URL,
      flow: { ...FLOW, returnTo },
    })),
    complete: vi.fn<IWebSsoProvider['complete']>(async () => signedIn),
    endSessionUrl: vi.fn(async (): Promise<string | null> => END_SESSION_URL),
  } satisfies IWebSsoProvider;
}

export function fakeSealer(): Mocked<IWebSessionSealer> {
  const sessions = new Map<string, OpenedWebSession>();
  return {
    sealSession: vi.fn((identity: WebSsoIdentity, ttlSeconds: number) => {
      sessions.set(SESSION_TOKEN, { ...identity, expiresAt: ttlSeconds });
      return SESSION_TOKEN;
    }),
    openSession: vi.fn((sealed: string | null) => (sealed ? (sessions.get(sealed) ?? null) : null)),
    sealFlow: vi.fn(() => FLOW_TOKEN),
    openFlow: vi.fn((sealed: string | null) => (sealed === FLOW_TOKEN ? FLOW : null)),
    flowTtlSeconds: vi.fn(() => FLOW_TTL_SECONDS),
    rotateKey: vi.fn(),
  } satisfies IWebSessionSealer;
}

export function fakeTelemetry(): Mocked<ITelemetry> {
  return { record: vi.fn() } satisfies ITelemetry;
}
