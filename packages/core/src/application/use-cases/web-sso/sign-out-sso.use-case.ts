/**
 * Sign the control center out (spec 156).
 *
 * Rotates the session key, which ends every browser session at once — the
 * single-user model has no per-session revocation list to keep. Returns the
 * provider's logout URL when it advertises one, so the browser can end the
 * provider session too; an unreachable provider never blocks the sign-out.
 */

import { inject, injectable } from 'tsyringe';
import type { IWebSessionSealer } from '../../ports/output/services/web-session-sealer.interface.js';
import type { IWebSsoProvider } from '../../ports/output/services/web-sso-provider.interface.js';
import { WEB_SSO_CONFIG_TOKEN, type WebSsoConfig } from './web-sso-config.js';

export type SignOutSsoResult = { enabled: false } | { enabled: true; endSessionUrl: string | null };

@injectable()
export class SignOutSsoUseCase {
  constructor(
    @inject(WEB_SSO_CONFIG_TOKEN) private readonly config: WebSsoConfig,
    @inject('IWebSsoProvider') private readonly provider: IWebSsoProvider,
    @inject('IWebSessionSealer') private readonly sealer: IWebSessionSealer
  ) {}

  async execute(): Promise<SignOutSsoResult> {
    if (!this.config.enabled) return { enabled: false };

    this.sealer.rotateKey();
    const endSessionUrl = await this.provider.endSessionUrl().catch(() => null);
    return { enabled: true, endSessionUrl };
  }
}
