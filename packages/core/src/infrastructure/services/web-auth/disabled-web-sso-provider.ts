/**
 * IWebSsoProvider registered while single sign-on is off (spec 156), so every
 * web-SSO token resolves either way. The use cases check the configuration
 * first and never call it; if something does, it fails like an unreachable
 * provider instead of signing anyone in.
 */

import {
  SsoProviderError,
  WebSsoFailure,
  type IWebSsoProvider,
  type WebSsoAuthorization,
  type WebSsoUser,
} from '../../../application/ports/output/services/web-sso-provider.interface.js';

export class DisabledWebSsoProvider implements IWebSsoProvider {
  begin(): Promise<WebSsoAuthorization> {
    return Promise.reject(new SsoProviderError(WebSsoFailure.Discovery));
  }

  complete(): Promise<WebSsoUser> {
    return Promise.reject(new SsoProviderError(WebSsoFailure.Discovery));
  }

  endSessionUrl(): Promise<string | null> {
    return Promise.resolve(null);
  }
}
