/**
 * Web SSO Provider Interface (spec 156)
 *
 * Output port for the OpenID Connect authorization code flow the control
 * center uses for browser sign-in. The adapter owns discovery, PKCE, state
 * and nonce, the token exchange and the ID token checks; the application
 * layer only decides who is admitted and what the session holds.
 */

/** Per-attempt secrets kept (sealed) in the browser between begin and complete. */
export interface WebSsoFlow {
  state: string;
  nonce: string;
  codeVerifier: string;
  /** Validated same-origin path to land on after sign-in. */
  returnTo: string;
}

export interface WebSsoAuthorization {
  authorizationUrl: string;
  flow: WebSsoFlow;
}

/** Claims as the provider sent them; values are untrusted JSON. */
export type WebSsoClaims = Readonly<Record<string, unknown>>;

export interface WebSsoUser {
  subject: string;
  /** Display name (name, preferred_username or email), if the provider sent one. */
  name: string | null;
  idTokenClaims: WebSsoClaims;
  /** Present only when the caller asked for userinfo. */
  userInfoClaims: WebSsoClaims | null;
}

export interface WebSsoCompleteOptions {
  /** Called with the validated ID token claims; true fetches userinfo too. */
  needsUserInfo(idTokenClaims: WebSsoClaims): boolean;
}

/** Which step of the flow failed. Logged; the provider's own text never is. */
export const WebSsoFailure = {
  Discovery: 'discovery',
  Callback: 'callback',
  TokenExchange: 'token-exchange',
  UserInfo: 'userinfo',
} as const;

export type WebSsoFailure = (typeof WebSsoFailure)[keyof typeof WebSsoFailure];

export class SsoProviderError extends Error {
  constructor(readonly failure: WebSsoFailure) {
    super(`Single sign-on failed at the ${failure} step`);
    this.name = 'SsoProviderError';
  }
}

export interface IWebSsoProvider {
  /** Start a sign-in: the URL to send the browser to, and the flow to keep. */
  begin(returnTo: string): Promise<WebSsoAuthorization>;

  /**
   * Finish a sign-in from the provider's redirect back.
   *
   * @throws SsoProviderError for any failure (bad state, replayed code,
   *   ID token checks, unreachable provider).
   */
  complete(
    callbackUrl: string,
    flow: WebSsoFlow,
    options: WebSsoCompleteOptions
  ): Promise<WebSsoUser>;

  /** The provider's RP-initiated logout URL, or null if it advertises none. */
  endSessionUrl(): Promise<string | null>;
}
