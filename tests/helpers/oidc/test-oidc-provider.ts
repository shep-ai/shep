/**
 * Live OpenID Connect provider for tests (spec 156).
 *
 * Runs panva's oidc-provider (an OpenID Certified OP) in-process on a loopback
 * port, so the openid-client adapter, the use cases and the routes are tested
 * against real discovery, real signed ID tokens and real code redemption, not
 * against a hand-written fake. `login()` drives the authorization endpoint
 * without a browser: it follows the redirects, finishes the login and consent
 * interaction for the requested account, and returns the URL the provider
 * redirected back to (the callback URL carrying `code` and `state`).
 */

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import Provider from 'oidc-provider';
import { CookieJar } from './cookie-jar.js';

const LOOPBACK = '127.0.0.1';
const INTERACTION_PATH = '/interaction/';
const MAX_REDIRECTS = 10;
const HTTP_REDIRECT_MIN = 300;
const HTTP_REDIRECT_MAX = 399;
const TEST_COOKIE_KEY = 'shep-test-oidc-provider-cookie-key';
/** Explicit lifetimes (seconds), so the provider does not warn about defaults. */
const ARTIFACT_TTL_SECONDS = 600;
const POST_METHOD = 'POST';
const LOGIN_FIELD = 'login';
const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';

/** The provider's login page for browser tests: a username, no password. */
const LOGIN_FORM = `<!doctype html><html><head><title>Test identity provider</title></head>
<body><h1>Sign in to the test identity provider</h1>
<form method="post"><label>Username <input name="${LOGIN_FIELD}" autofocus></label>
<button type="submit">Sign in</button></form></body></html>`;

async function readFormField(req: http.IncomingMessage, name: string): Promise<string | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8')).get(name);
}

export interface TestOidcClient {
  clientId: string;
  /** Omit for a public client (PKCE, no client authentication). */
  clientSecret?: string;
  redirectUri: string;
}

export interface TestOidcAccount {
  id: string;
  name: string;
  groups?: string[];
  /** Send the groups from userinfo only, as Keycloak and Authentik often do. */
  groupsOnlyInUserInfo?: boolean;
}

export interface TestOidcProviderOptions {
  clients: TestOidcClient[];
  accounts: TestOidcAccount[];
  /** Listen on this port (default: a free one). */
  port?: number;
}

export interface TestOidcProvider {
  issuer: string;
  port: number;
  /** Sign `accountId` in at `authorizationUrl`; returns the redirect back. */
  login(authorizationUrl: string, accountId: string): Promise<string>;
  close(): Promise<void>;
}

/** Reserve a free loopback port and release it (for "provider comes up later" tests). */
export async function reserveFreePort(): Promise<number> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, LOOPBACK, resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

function accountClaims(account: TestOidcAccount, use: 'id_token' | 'userinfo') {
  const sendGroups = account.groups && (use === 'userinfo' || !account.groupsOnlyInUserInfo);
  return {
    sub: account.id,
    name: account.name,
    ...(sendGroups ? { groups: account.groups } : {}),
  };
}

function createProvider(issuer: string, options: TestOidcProviderOptions): Provider {
  const accounts = new Map(options.accounts.map((account) => [account.id, account]));
  return new Provider(issuer, {
    clients: options.clients.map((client) => ({
      client_id: client.clientId,
      ...(client.clientSecret
        ? { client_secret: client.clientSecret, token_endpoint_auth_method: 'client_secret_basic' }
        : { token_endpoint_auth_method: 'none' }),
      redirect_uris: [client.redirectUri],
      response_types: ['code'],
      grant_types: ['authorization_code'],
    })),
    claims: { openid: ['sub'], profile: ['name', 'groups'] },
    // Put the profile claims (and so the groups) in the ID token, as most
    // providers configured for group checks do.
    conformIdTokenClaims: false,
    cookies: { keys: [TEST_COOKIE_KEY] },
    features: { devInteractions: { enabled: false } },
    pkce: { required: () => true },
    ttl: {
      Interaction: ARTIFACT_TTL_SECONDS,
      Grant: ARTIFACT_TTL_SECONDS,
      Session: ARTIFACT_TTL_SECONDS,
      AccessToken: ARTIFACT_TTL_SECONDS,
      IdToken: ARTIFACT_TTL_SECONDS,
    },
    interactions: { url: (_ctx, interaction) => `${INTERACTION_PATH}${interaction.uid}` },
    findAccount: (_ctx, id) => {
      const account = accounts.get(id);
      if (!account) return undefined;
      return { accountId: id, claims: (use) => accountClaims(account, use) };
    },
  });
}

export async function startTestOidcProvider(
  options: TestOidcProviderOptions
): Promise<TestOidcProvider> {
  const port = options.port ?? (await reserveFreePort());
  const issuer = `http://${LOOPBACK}:${port}`;
  const provider = createProvider(issuer, options);
  const handle = provider.callback();
  let pendingAccount: string | null = null;

  const finishInteraction = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const details = await provider.interactionDetails(req, res);
    // login() names the account; a browser types it into the login form.
    let accountId = pendingAccount;
    pendingAccount = null;
    if (!accountId && req.method === POST_METHOD) accountId = await readFormField(req, LOGIN_FIELD);
    if (!accountId) {
      res.setHeader('content-type', HTML_CONTENT_TYPE);
      res.end(LOGIN_FORM);
      return;
    }
    const clientId = details.params.client_id ?? '';
    const grant = new provider.Grant({ accountId, clientId });
    grant.addOIDCScope(details.params.scope ?? 'openid');
    const grantId = await grant.save();
    await provider.interactionFinished(
      req,
      res,
      { login: { accountId }, consent: { grantId } },
      { mergeWithLastSubmission: false }
    );
  };

  const server = http.createServer((req, res) => {
    if (req.url?.startsWith(INTERACTION_PATH)) {
      finishInteraction(req, res).catch((error: unknown) => {
        res.statusCode = 500;
        res.end(error instanceof Error ? error.message : String(error));
      });
      return;
    }
    handle(req, res);
  });
  await new Promise<void>((resolve) => server.listen(port, LOOPBACK, resolve));

  const login = async (authorizationUrl: string, accountId: string): Promise<string> => {
    pendingAccount = accountId;
    const jar = new CookieJar();
    let url = authorizationUrl;
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      if (!url.startsWith(issuer)) return url;
      const response = await fetch(url, {
        redirect: 'manual',
        headers: { cookie: jar.header(new URL(url).pathname) },
      });
      jar.store(response);
      const location = response.headers.get('location');
      if (response.status < HTTP_REDIRECT_MIN || response.status > HTTP_REDIRECT_MAX || !location) {
        throw new Error(
          `test OIDC provider: ${url} answered ${response.status}: ${await response.text()}`
        );
      }
      url = new URL(location, url).toString();
    }
    throw new Error('test OIDC provider: too many redirects');
  };

  const close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { issuer, port, login, close };
}
