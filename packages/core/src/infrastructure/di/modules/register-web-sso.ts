/**
 * Web single sign-on (spec 156): the provider adapter, the session sealer,
 * the configuration the use cases act on, and the use cases themselves, plus
 * string-token aliases for the web routes (Turbopack cannot resolve
 * `.js`→`.ts` imports inside `@shepai/core`, so the web addresses use cases
 * by name).
 *
 * Every token resolves whether SSO is on or off: off, the use cases report
 * `enabled: false` and the provider is an inert stand-in. The environment is
 * read on first resolve, not at registration, so a CLI command never fails
 * on an SSO typo; an Invalid configuration throws at resolve (fail closed) —
 * by then the daemon has already refused to start and the proxy answers 503.
 */

import { instanceCachingFactory, type DependencyContainer } from 'tsyringe';

import type { IClock } from '../../../application/ports/output/services/clock.interface.js';
import type { IWebSessionSealer } from '../../../application/ports/output/services/web-session-sealer.interface.js';
import type { IWebSsoProvider } from '../../../application/ports/output/services/web-sso-provider.interface.js';
import {
  WEB_SSO_CONFIG_TOKEN,
  type WebSsoConfig,
} from '../../../application/use-cases/web-sso/web-sso-config.js';
import { BeginSsoSignInUseCase } from '../../../application/use-cases/web-sso/begin-sso-sign-in.use-case.js';
import { CompleteSsoSignInUseCase } from '../../../application/use-cases/web-sso/complete-sso-sign-in.use-case.js';
import { SignOutSsoUseCase } from '../../../application/use-cases/web-sso/sign-out-sso.use-case.js';
import { GetWebSsoSessionUseCase } from '../../../application/use-cases/web-sso/get-web-sso-session.use-case.js';
import { DisabledWebSsoProvider } from '../../services/web-auth/disabled-web-sso-provider.js';
import { OpenIdClientSsoProvider } from '../../services/web-auth/openid-client-sso-provider.js';
import { SealedWebSessionAdapter } from '../../services/web-auth/sealed-web-session.adapter.js';
import {
  SsoConfigKind,
  parseSsoConfig,
  ssoMisconfiguredMessage,
  type SsoConfig,
  type SsoConfigResult,
} from '../../services/web-auth/sso-config.js';

/** String aliases the web routes resolve. */
export const WEB_SSO_USE_CASE_TOKENS = {
  BeginSsoSignIn: 'BeginSsoSignInUseCase',
  CompleteSsoSignIn: 'CompleteSsoSignInUseCase',
  SignOutSso: 'SignOutSsoUseCase',
  GetWebSsoSession: 'GetWebSsoSessionUseCase',
} as const;

function useCaseConfig(config: SsoConfig | null): WebSsoConfig {
  if (!config) return { enabled: false };
  return {
    enabled: true,
    requiredGroup: config.requiredGroup,
    groupsClaim: config.groupsClaim,
    sessionTtlSeconds: config.sessionTtlSeconds,
  };
}

export function registerWebSso(
  container: DependencyContainer,
  readConfig: () => SsoConfigResult = () => parseSsoConfig()
): void {
  let cached: SsoConfigResult | null = null;
  const enabledConfig = (): SsoConfig | null => {
    cached ??= readConfig();
    if (cached.kind === SsoConfigKind.Invalid) {
      throw new Error(ssoMisconfiguredMessage(cached.problems));
    }
    return cached.kind === SsoConfigKind.Enabled ? cached.config : null;
  };

  container.register<WebSsoConfig>(WEB_SSO_CONFIG_TOKEN, {
    useFactory: instanceCachingFactory(() => useCaseConfig(enabledConfig())),
  });
  // One adapter per process: it caches the provider's discovery document.
  container.register<IWebSsoProvider>('IWebSsoProvider', {
    useFactory: instanceCachingFactory(() => {
      const config = enabledConfig();
      return config ? new OpenIdClientSsoProvider(config) : new DisabledWebSsoProvider();
    }),
  });
  container.register<IWebSessionSealer>('IWebSessionSealer', {
    useFactory: (c) => new SealedWebSessionAdapter(c.resolve<IClock>('IClock')),
  });

  container.registerSingleton(BeginSsoSignInUseCase);
  container.registerSingleton(CompleteSsoSignInUseCase);
  container.registerSingleton(SignOutSsoUseCase);
  container.registerSingleton(GetWebSsoSessionUseCase);

  container.register(WEB_SSO_USE_CASE_TOKENS.BeginSsoSignIn, {
    useFactory: (c) => c.resolve(BeginSsoSignInUseCase),
  });
  container.register(WEB_SSO_USE_CASE_TOKENS.CompleteSsoSignIn, {
    useFactory: (c) => c.resolve(CompleteSsoSignInUseCase),
  });
  container.register(WEB_SSO_USE_CASE_TOKENS.SignOutSso, {
    useFactory: (c) => c.resolve(SignOutSsoUseCase),
  });
  container.register(WEB_SSO_USE_CASE_TOKENS.GetWebSsoSession, {
    useFactory: (c) => c.resolve(GetWebSsoSessionUseCase),
  });
}
