/**
 * Who is signed in to the control center, for the UI (spec 156).
 */

import { inject, injectable } from 'tsyringe';
import type { IWebSessionSealer } from '../../ports/output/services/web-session-sealer.interface.js';
import { WEB_SSO_CONFIG_TOKEN, type WebSsoConfig } from './web-sso-config.js';

export type GetWebSsoSessionResult = { enabled: false } | { enabled: true; name: string | null };

@injectable()
export class GetWebSsoSessionUseCase {
  constructor(
    @inject(WEB_SSO_CONFIG_TOKEN) private readonly config: WebSsoConfig,
    @inject('IWebSessionSealer') private readonly sealer: IWebSessionSealer
  ) {}

  execute(sessionToken: string | null): GetWebSsoSessionResult {
    if (!this.config.enabled) return { enabled: false };
    return { enabled: true, name: this.sealer.openSession(sessionToken)?.name ?? null };
  }
}
