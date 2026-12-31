/**
 * Start a browser sign-in through the OpenID Connect provider (spec 156).
 *
 * Returns the provider URL to send the browser to and the sealed flow the
 * browser keeps until the provider redirects back. The return path is
 * re-validated here, so no caller can smuggle an off-site redirect through it.
 */

import { inject, injectable } from 'tsyringe';
import { safeReturnPath } from '../../../domain/shared/sso-return-path.js';
import type { IWebSessionSealer } from '../../ports/output/services/web-session-sealer.interface.js';
import type { IWebSsoProvider } from '../../ports/output/services/web-sso-provider.interface.js';
import { WEB_SSO_CONFIG_TOKEN, type WebSsoConfig } from './web-sso-config.js';

export type BeginSsoSignInResult =
  | { enabled: false }
  | {
      enabled: true;
      authorizationUrl: string;
      /** Sealed sign-in attempt for the browser to hold. */
      flowToken: string;
      flowMaxAgeSeconds: number;
    };

@injectable()
export class BeginSsoSignInUseCase {
  constructor(
    @inject(WEB_SSO_CONFIG_TOKEN) private readonly config: WebSsoConfig,
    @inject('IWebSsoProvider') private readonly provider: IWebSsoProvider,
    @inject('IWebSessionSealer') private readonly sealer: IWebSessionSealer
  ) {}

  async execute(returnTo: string | null): Promise<BeginSsoSignInResult> {
    if (!this.config.enabled) return { enabled: false };

    const { authorizationUrl, flow } = await this.provider.begin(safeReturnPath(returnTo));
    return {
      enabled: true,
      authorizationUrl,
      flowToken: this.sealer.sealFlow(flow),
      flowMaxAgeSeconds: this.sealer.flowTtlSeconds(),
    };
  }
}
