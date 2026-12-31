/**
 * openid-client adapter for the web SSO provider port (spec 156).
 *
 * The only module that imports openid-client. Discovery runs on first use and
 * is cached for the life of the instance; a failed discovery is not cached,
 * so a provider that was down at daemon start is picked up on the next
 * sign-in. Every failure surfaces as SsoProviderError naming the step, never
 * the provider's own error text (it can echo request parameters).
 */

import * as oidc from 'openid-client';
import {
  SsoProviderError,
  WebSsoFailure,
  type IWebSsoProvider,
  type WebSsoAuthorization,
  type WebSsoClaims,
  type WebSsoCompleteOptions,
  type WebSsoFlow,
  type WebSsoUser,
} from '../../../application/ports/output/services/web-sso-provider.interface.js';
import type { SsoConfig } from './sso-config.js';

const PKCE_METHOD = 'S256';
const RESPONSE_TYPE_CODE = 'code';
const INSECURE_PROTOCOL = 'http:';
const DISCOVERY_TIMEOUT_SECONDS = 10;

/** Callback query parameters the adapter reads before redeeming the code. */
const CALLBACK_PARAM = { State: 'state', Error: 'error' } as const;

/** Claims tried, in order, for the display name. */
const NAME_CLAIMS = ['name', 'preferred_username', 'email'] as const;

function displayName(...sources: (WebSsoClaims | null)[]): string | null {
  for (const claims of sources) {
    for (const claim of NAME_CLAIMS) {
      const value = claims?.[claim];
      if (typeof value === 'string' && value.trim() !== '') return value;
    }
  }
  return null;
}

export class OpenIdClientSsoProvider implements IWebSsoProvider {
  private discovered: Promise<oidc.Configuration> | null = null;

  constructor(private readonly config: SsoConfig) {}

  async begin(returnTo: string): Promise<WebSsoAuthorization> {
    const configuration = await this.configuration();
    const flow: WebSsoFlow = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      codeVerifier: oidc.randomPKCECodeVerifier(),
      returnTo,
    };
    const authorizationUrl = oidc.buildAuthorizationUrl(configuration, {
      response_type: RESPONSE_TYPE_CODE,
      redirect_uri: this.config.redirectUri,
      scope: this.config.scopes.join(' '),
      state: flow.state,
      nonce: flow.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(flow.codeVerifier),
      code_challenge_method: PKCE_METHOD,
    });
    return { authorizationUrl: authorizationUrl.toString(), flow };
  }

  async complete(
    callbackUrl: string,
    flow: WebSsoFlow,
    options: WebSsoCompleteOptions
  ): Promise<WebSsoUser> {
    const configuration = await this.configuration();
    const callback = this.checkedCallback(callbackUrl, flow);

    let tokens: Awaited<ReturnType<typeof oidc.authorizationCodeGrant>>;
    try {
      tokens = await oidc.authorizationCodeGrant(configuration, callback, {
        expectedState: flow.state,
        expectedNonce: flow.nonce,
        pkceCodeVerifier: flow.codeVerifier,
        idTokenExpected: true,
      });
    } catch {
      throw new SsoProviderError(WebSsoFailure.TokenExchange);
    }

    const idTokenClaims = tokens.claims();
    if (!idTokenClaims) throw new SsoProviderError(WebSsoFailure.TokenExchange);

    let userInfoClaims: WebSsoClaims | null = null;
    if (options.needsUserInfo(idTokenClaims)) {
      try {
        userInfoClaims = await oidc.fetchUserInfo(
          configuration,
          tokens.access_token,
          idTokenClaims.sub
        );
      } catch {
        throw new SsoProviderError(WebSsoFailure.UserInfo);
      }
    }

    return {
      subject: idTokenClaims.sub,
      name: displayName(idTokenClaims, userInfoClaims),
      idTokenClaims,
      userInfoClaims,
    };
  }

  async endSessionUrl(): Promise<string | null> {
    const configuration = await this.configuration();
    if (!configuration.serverMetadata().end_session_endpoint) return null;
    return oidc.buildEndSessionUrl(configuration, { client_id: this.config.clientId }).toString();
  }

  /**
   * Refuse a provider error response or a foreign state before any network
   * call: neither may reach the token endpoint.
   */
  private checkedCallback(callbackUrl: string, flow: WebSsoFlow): URL {
    let url: URL;
    try {
      url = new URL(callbackUrl);
    } catch {
      throw new SsoProviderError(WebSsoFailure.Callback);
    }
    const params = url.searchParams;
    if (params.has(CALLBACK_PARAM.Error) || params.get(CALLBACK_PARAM.State) !== flow.state) {
      throw new SsoProviderError(WebSsoFailure.Callback);
    }
    return url;
  }

  private configuration(): Promise<oidc.Configuration> {
    this.discovered ??= this.discover().catch((error: unknown) => {
      this.discovered = null;
      throw error;
    });
    return this.discovered;
  }

  private async discover(): Promise<oidc.Configuration> {
    const { issuer, clientId, clientSecret } = this.config;
    const issuerUrl = new URL(issuer);
    // parseSsoConfig allows plain http for a loopback issuer only.
    const execute = issuerUrl.protocol === INSECURE_PROTOCOL ? [oidc.allowInsecureRequests] : [];
    try {
      return await oidc.discovery(
        issuerUrl,
        clientId,
        undefined,
        clientSecret ? oidc.ClientSecretBasic(clientSecret) : oidc.None(),
        { execute, timeout: DISCOVERY_TIMEOUT_SECONDS }
      );
    } catch {
      throw new SsoProviderError(WebSsoFailure.Discovery);
    }
  }
}
