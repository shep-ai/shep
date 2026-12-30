/**
 * CompleteSsoSignInUseCase (spec 156): admission by group over the ID token
 * then userinfo, a session only for an admitted user, and one content-free
 * telemetry event per attempt.
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { SsoSignInOutcome, TelemetryEvent } from '@/domain/generated/output.js';
import {
  SsoProviderError,
  WebSsoFailure,
} from '@/application/ports/output/services/web-sso-provider.interface.js';
import { CompleteSsoSignInUseCase } from '@/application/use-cases/web-sso/complete-sso-sign-in.use-case.js';
import type { WebSsoConfig } from '@/application/use-cases/web-sso/web-sso-config.js';
import {
  CALLBACK_URL,
  DISABLED,
  FLOW,
  FLOW_TOKEN,
  SESSION_TOKEN,
  SESSION_TTL_SECONDS,
  enabled,
  fakeProvider,
  fakeSealer,
  fakeTelemetry,
  user,
} from './web-sso-doubles.js';

const GROUP = 'shep-admins';

function setup(config: WebSsoConfig, signedIn = user()) {
  const provider = fakeProvider(signedIn);
  const sealer = fakeSealer();
  const telemetry = fakeTelemetry();
  const useCase = new CompleteSsoSignInUseCase(config, provider, sealer, telemetry);
  const run = (flowToken: string | null = FLOW_TOKEN) =>
    useCase.execute({ callbackUrl: CALLBACK_URL, flowToken });
  return { provider, sealer, telemetry, run };
}

describe('CompleteSsoSignInUseCase', () => {
  it('reports SSO off without touching the provider', async () => {
    const { provider, telemetry, run } = setup(DISABLED);

    expect(await run()).toEqual({ enabled: false });
    expect(provider.complete).not.toHaveBeenCalled();
    expect(telemetry.record).not.toHaveBeenCalled();
  });

  it('signs an authenticated user in when no group is required', async () => {
    const { provider, sealer, telemetry, run } = setup(enabled());

    expect(await run()).toEqual({
      enabled: true,
      outcome: SsoSignInOutcome.Succeeded,
      sessionToken: SESSION_TOKEN,
      sessionMaxAgeSeconds: SESSION_TTL_SECONDS,
      returnTo: FLOW.returnTo,
    });
    expect(provider.complete).toHaveBeenCalledWith(CALLBACK_URL, FLOW, expect.any(Object));
    expect(sealer.sealSession).toHaveBeenCalledWith(
      { subject: 'alice-sub', name: 'Alice' },
      SESSION_TTL_SECONDS
    );
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.WebSsoSignIn, {
      outcome: SsoSignInOutcome.Succeeded,
      groupRequired: false,
    });
  });

  it('falls back to the subject when the provider sent no display name', async () => {
    const { sealer, run } = setup(enabled(), user({ name: null }));

    await run();

    expect(sealer.sealSession).toHaveBeenCalledWith(
      { subject: 'alice-sub', name: 'alice-sub' },
      SESSION_TTL_SECONDS
    );
  });

  it('admits a member of the required group from the ID token without userinfo', async () => {
    const { provider, run } = setup(
      enabled(GROUP),
      user({ idTokenClaims: { sub: 'alice-sub', groups: [GROUP] } })
    );

    const result = await run();

    expect(result).toMatchObject({ outcome: SsoSignInOutcome.Succeeded });
    const options = provider.complete.mock.calls[0]?.[2];
    expect(options?.needsUserInfo({ groups: [GROUP] })).toBe(false);
  });

  it('asks for userinfo only when a group is required and the ID token lacks the claim', async () => {
    const off = setup(enabled());
    await off.run();
    expect(off.provider.complete.mock.calls[0]?.[2].needsUserInfo({})).toBe(false);

    const on = setup(enabled(GROUP), user({ userInfoClaims: { groups: [GROUP] } }));
    expect(await on.run()).toMatchObject({ outcome: SsoSignInOutcome.Succeeded });
    expect(on.provider.complete.mock.calls[0]?.[2].needsUserInfo({})).toBe(true);
  });

  it('denies a user outside the required group and creates no session', async () => {
    const { sealer, telemetry, run } = setup(
      enabled(GROUP),
      user({ idTokenClaims: { sub: 'alice-sub', groups: ['staff'] } })
    );

    expect(await run()).toEqual({ enabled: true, outcome: SsoSignInOutcome.DeniedGroup });
    expect(sealer.sealSession).not.toHaveBeenCalled();
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.WebSsoSignIn, {
      outcome: SsoSignInOutcome.DeniedGroup,
      groupRequired: true,
    });
  });

  it('fails a callback whose flow cookie is missing or forged', async () => {
    const { provider, telemetry, run } = setup(enabled());

    expect(await run(null)).toEqual({ enabled: true, outcome: SsoSignInOutcome.Failed });
    expect(await run('forged')).toEqual({ enabled: true, outcome: SsoSignInOutcome.Failed });
    expect(provider.complete).not.toHaveBeenCalled();
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.WebSsoSignIn, {
      outcome: SsoSignInOutcome.Failed,
      groupRequired: false,
    });
  });

  it('fails, without a session, when the provider rejects the callback', async () => {
    const { provider, sealer, telemetry, run } = setup(enabled(GROUP));
    provider.complete.mockRejectedValueOnce(new SsoProviderError(WebSsoFailure.TokenExchange));

    expect(await run()).toEqual({ enabled: true, outcome: SsoSignInOutcome.Failed });
    expect(sealer.sealSession).not.toHaveBeenCalled();
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.WebSsoSignIn, {
      outcome: SsoSignInOutcome.Failed,
      groupRequired: true,
    });
  });

  it('records exactly the outcome and the group flag, nothing about the user', async () => {
    const { telemetry, run } = setup(enabled());

    await run();

    const [, properties] = telemetry.record.mock.calls[0] ?? [];
    expect(Object.keys(properties as object).sort()).toEqual(['groupRequired', 'outcome']);
  });
});
