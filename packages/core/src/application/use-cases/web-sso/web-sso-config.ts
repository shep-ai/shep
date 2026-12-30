/**
 * The part of the single sign-on configuration the use cases act on,
 * injected under WEB_SSO_CONFIG_TOKEN. Infrastructure builds it from the
 * environment; `enabled: false` means SSO is off and every web-SSO use case
 * reports exactly that.
 */

export const WEB_SSO_CONFIG_TOKEN = 'WebSsoConfig';

export type WebSsoConfig =
  | { enabled: false }
  | {
      enabled: true;
      /** null admits every user the provider authenticates. */
      requiredGroup: string | null;
      /** Claim name or dot path holding the user's groups. */
      groupsClaim: string;
      sessionTtlSeconds: number;
    };
