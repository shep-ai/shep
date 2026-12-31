/**
 * Integration tests — openid-client SSO adapter against a live provider.
 *
 * The provider is panva's oidc-provider running in-process
 * (tests/helpers/oidc/test-oidc-provider.ts), so discovery, PKCE, the token
 * exchange and the ID token checks are the real ones.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SsoProviderError,
  WebSsoFailure,
  type WebSsoCompleteOptions,
} from '@/application/ports/output/services/web-sso-provider.interface.js';
import { OpenIdClientSsoProvider } from '@/infrastructure/services/web-auth/openid-client-sso-provider.js';
import type { SsoConfig } from '@/infrastructure/services/web-auth/sso-config.js';
import {
  reserveFreePort,
  startTestOidcProvider,
  type TestOidcProvider,
} from '../../../../helpers/oidc/test-oidc-provider.js';

const PUBLIC_ORIGIN = 'http://localhost:4050';
const REDIRECT_URI = `${PUBLIC_ORIGIN}/api/auth/callback`;
const CONFIDENTIAL = { clientId: 'shep-confidential', clientSecret: 'c'.repeat(32) };
const PUBLIC_CLIENT = 'shep-public';
const OTHER_CLIENT = 'some-other-app';
const RETURN_TO = '/features?tab=open';

const ALICE = { id: 'alice', name: 'Alice Admin', groups: ['shep-admins', 'staff'] };
const BOB = { id: 'bob', name: 'Bob Builder', groups: ['shep-admins'], groupsOnlyInUserInfo: true };

const NO_USERINFO: WebSsoCompleteOptions = { needsUserInfo: () => false };
const WANT_USERINFO: WebSsoCompleteOptions = { needsUserInfo: () => true };

function configFor(issuer: string, clientId: string, clientSecret: string | null): SsoConfig {
  return {
    issuer,
    clientId,
    clientSecret,
    scopes: ['openid', 'profile'],
    requiredGroup: null,
    groupsClaim: 'groups',
    sessionTtlSeconds: 3600,
    publicOrigin: PUBLIC_ORIGIN,
    redirectUri: REDIRECT_URI,
    secureCookies: false,
  };
}

async function expectFailure(promise: Promise<unknown>, failure: WebSsoFailure): Promise<void> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(SsoProviderError);
  expect((error as SsoProviderError).failure).toBe(failure);
}

describe('OpenIdClientSsoProvider (live provider)', () => {
  let op: TestOidcProvider;
  let confidential: OpenIdClientSsoProvider;

  beforeAll(async () => {
    op = await startTestOidcProvider({
      clients: [
        { ...CONFIDENTIAL, redirectUri: REDIRECT_URI },
        { clientId: PUBLIC_CLIENT, redirectUri: REDIRECT_URI },
        { clientId: OTHER_CLIENT, redirectUri: REDIRECT_URI },
      ],
      accounts: [ALICE, BOB],
    });
    confidential = new OpenIdClientSsoProvider(
      configFor(op.issuer, CONFIDENTIAL.clientId, CONFIDENTIAL.clientSecret)
    );
  });

  afterAll(async () => {
    await op.close();
  });

  it('builds a PKCE S256 authorization URL carrying state and nonce', async () => {
    const { authorizationUrl, flow } = await confidential.begin(RETURN_TO);
    const url = new URL(authorizationUrl);

    expect(url.origin).toBe(op.issuer);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('state')).toBe(flow.state);
    expect(url.searchParams.get('nonce')).toBe(flow.nonce);
    expect(url.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(url.searchParams.get('scope')).toBe('openid profile');
    expect(flow.returnTo).toBe(RETURN_TO);
    expect(authorizationUrl).not.toContain(flow.codeVerifier);
  });

  it('signs a confidential client in and returns the ID token claims', async () => {
    const { authorizationUrl, flow } = await confidential.begin(RETURN_TO);
    const callback = await op.login(authorizationUrl, ALICE.id);

    const user = await confidential.complete(callback, flow, NO_USERINFO);

    expect(user.subject).toBe(ALICE.id);
    expect(user.name).toBe(ALICE.name);
    expect(user.idTokenClaims.groups).toEqual(ALICE.groups);
    expect(user.userInfoClaims).toBeNull();
  });

  it('signs a public client in with PKCE alone', async () => {
    const publicClient = new OpenIdClientSsoProvider(configFor(op.issuer, PUBLIC_CLIENT, null));
    const { authorizationUrl, flow } = await publicClient.begin('/');
    const callback = await op.login(authorizationUrl, ALICE.id);

    await expect(publicClient.complete(callback, flow, NO_USERINFO)).resolves.toMatchObject({
      subject: ALICE.id,
    });
  });

  it('fetches userinfo when asked, for groups the ID token does not carry', async () => {
    const { authorizationUrl, flow } = await confidential.begin('/');
    const callback = await op.login(authorizationUrl, BOB.id);
    const seen: unknown[] = [];

    const user = await confidential.complete(callback, flow, {
      needsUserInfo: (claims) => {
        seen.push(claims.groups);
        return WANT_USERINFO.needsUserInfo(claims);
      },
    });

    expect(seen).toEqual([undefined]);
    expect(user.idTokenClaims.groups).toBeUndefined();
    expect(user.userInfoClaims?.groups).toEqual(BOB.groups);
  });

  it('rejects a callback whose state does not match the flow', async () => {
    const { authorizationUrl, flow } = await confidential.begin('/');
    const callback = await op.login(authorizationUrl, ALICE.id);

    await expectFailure(
      confidential.complete(callback, { ...flow, state: 'forged-state' }, NO_USERINFO),
      WebSsoFailure.Callback
    );
  });

  it('rejects a replayed authorization code', async () => {
    const { authorizationUrl, flow } = await confidential.begin('/');
    const callback = await op.login(authorizationUrl, ALICE.id);
    await confidential.complete(callback, flow, NO_USERINFO);

    await expectFailure(
      confidential.complete(callback, flow, NO_USERINFO),
      WebSsoFailure.TokenExchange
    );
  });

  it('rejects a code issued to another client', async () => {
    const other = new OpenIdClientSsoProvider(configFor(op.issuer, OTHER_CLIENT, null));
    const { authorizationUrl, flow } = await other.begin('/');
    const callback = await op.login(authorizationUrl, ALICE.id);

    await expectFailure(
      confidential.complete(callback, flow, NO_USERINFO),
      WebSsoFailure.TokenExchange
    );
  });

  it('names the provider end-session endpoint for sign-out', async () => {
    const url = new URL((await confidential.endSessionUrl()) ?? '');

    expect(url.origin).toBe(op.issuer);
    expect(url.searchParams.get('client_id')).toBe(CONFIDENTIAL.clientId);
  });

  it('does not cache a failed discovery: an issuer that comes up later works', async () => {
    const port = await reserveFreePort();
    const late = new OpenIdClientSsoProvider(
      configFor(`http://127.0.0.1:${port}`, PUBLIC_CLIENT, null)
    );

    await expectFailure(late.begin('/'), WebSsoFailure.Discovery);

    const lateOp = await startTestOidcProvider({
      port,
      clients: [{ clientId: PUBLIC_CLIENT, redirectUri: REDIRECT_URI }],
      accounts: [ALICE],
    });
    try {
      await expect(late.begin('/')).resolves.toHaveProperty('authorizationUrl');
    } finally {
      await lateOp.close();
    }
  });
});
