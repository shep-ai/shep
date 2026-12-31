/**
 * Finish a browser sign-in from the provider's redirect back (spec 156).
 *
 * The provider adapter has already checked state, nonce, PKCE and the ID
 * token; this decides admission. With a required group, the configured claim
 * is read from the ID token and, only if it is absent there, from userinfo.
 * Every attempt records one `web.sso.signin` event carrying the outcome and
 * whether a group was required — never who signed in.
 */

import { inject, injectable } from 'tsyringe';
import { SsoSignInOutcome, TelemetryEvent } from '../../../domain/generated/output.js';
import { isAdmittedByGroup, readClaim } from '../../../domain/shared/sso-group-admission.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import type { IWebSessionSealer } from '../../ports/output/services/web-session-sealer.interface.js';
import type {
  IWebSsoProvider,
  WebSsoUser,
} from '../../ports/output/services/web-sso-provider.interface.js';
import { WEB_SSO_CONFIG_TOKEN, type WebSsoConfig } from './web-sso-config.js';

export interface CompleteSsoSignInInput {
  /** The full URL the provider redirected the browser to. */
  callbackUrl: string;
  /** The sealed flow from BeginSsoSignInUseCase, as the browser sent it back. */
  flowToken: string | null;
}

export type CompleteSsoSignInResult =
  | { enabled: false }
  | {
      enabled: true;
      outcome: typeof SsoSignInOutcome.Succeeded;
      sessionToken: string;
      sessionMaxAgeSeconds: number;
      returnTo: string;
    }
  | { enabled: true; outcome: typeof SsoSignInOutcome.DeniedGroup }
  | { enabled: true; outcome: typeof SsoSignInOutcome.Failed };

type EnabledConfig = Extract<WebSsoConfig, { enabled: true }>;

@injectable()
export class CompleteSsoSignInUseCase {
  constructor(
    @inject(WEB_SSO_CONFIG_TOKEN) private readonly config: WebSsoConfig,
    @inject('IWebSsoProvider') private readonly provider: IWebSsoProvider,
    @inject('IWebSessionSealer') private readonly sealer: IWebSessionSealer,
    @inject('ITelemetry') private readonly telemetry: ITelemetry
  ) {}

  async execute(input: CompleteSsoSignInInput): Promise<CompleteSsoSignInResult> {
    if (!this.config.enabled) return { enabled: false };
    const config = this.config;

    const flow = this.sealer.openFlow(input.flowToken);
    if (!flow) return this.finish(config, { enabled: true, outcome: SsoSignInOutcome.Failed });

    let user: WebSsoUser;
    try {
      user = await this.provider.complete(input.callbackUrl, flow, {
        needsUserInfo: (claims) =>
          config.requiredGroup !== null && readClaim(claims, config.groupsClaim) === undefined,
      });
    } catch {
      return this.finish(config, { enabled: true, outcome: SsoSignInOutcome.Failed });
    }

    const admitted = isAdmittedByGroup(
      [user.idTokenClaims, user.userInfoClaims],
      config.groupsClaim,
      config.requiredGroup
    );
    if (!admitted) {
      return this.finish(config, { enabled: true, outcome: SsoSignInOutcome.DeniedGroup });
    }

    const sessionToken = this.sealer.sealSession(
      { subject: user.subject, name: user.name ?? user.subject },
      config.sessionTtlSeconds
    );
    return this.finish(config, {
      enabled: true,
      outcome: SsoSignInOutcome.Succeeded,
      sessionToken,
      sessionMaxAgeSeconds: config.sessionTtlSeconds,
      returnTo: flow.returnTo,
    });
  }

  private finish<R extends Extract<CompleteSsoSignInResult, { enabled: true }>>(
    config: EnabledConfig,
    result: R
  ): R {
    this.telemetry.record(TelemetryEvent.WebSsoSignIn, {
      outcome: result.outcome,
      groupRequired: config.requiredGroup !== null,
    });
    return result;
  }
}
