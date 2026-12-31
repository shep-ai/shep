/**
 * Begin, sign-out and session-lookup use cases for web SSO (spec 156).
 */

import 'reflect-metadata';
import { describe, it, expect } from 'vitest';
import { BeginSsoSignInUseCase } from '@/application/use-cases/web-sso/begin-sso-sign-in.use-case.js';
import { SignOutSsoUseCase } from '@/application/use-cases/web-sso/sign-out-sso.use-case.js';
import { GetWebSsoSessionUseCase } from '@/application/use-cases/web-sso/get-web-sso-session.use-case.js';
import {
  AUTHORIZATION_URL,
  DISABLED,
  END_SESSION_URL,
  FLOW_TOKEN,
  FLOW_TTL_SECONDS,
  SESSION_TOKEN,
  enabled,
  fakeProvider,
  fakeSealer,
} from './web-sso-doubles.js';

describe('BeginSsoSignInUseCase', () => {
  it('reports SSO off', async () => {
    const provider = fakeProvider();
    const useCase = new BeginSsoSignInUseCase(DISABLED, provider, fakeSealer());

    expect(await useCase.execute('/features')).toEqual({ enabled: false });
    expect(provider.begin).not.toHaveBeenCalled();
  });

  it('starts a sign-in and seals the flow for the browser', async () => {
    const provider = fakeProvider();
    const sealer = fakeSealer();
    const useCase = new BeginSsoSignInUseCase(enabled(), provider, sealer);

    expect(await useCase.execute('/features?tab=1')).toEqual({
      enabled: true,
      authorizationUrl: AUTHORIZATION_URL,
      flowToken: FLOW_TOKEN,
      flowMaxAgeSeconds: FLOW_TTL_SECONDS,
    });
    expect(provider.begin).toHaveBeenCalledWith('/features?tab=1');
    expect(sealer.sealFlow).toHaveBeenCalledWith(
      expect.objectContaining({ returnTo: '/features?tab=1' })
    );
  });

  it('never carries an off-site return path into the flow', async () => {
    const provider = fakeProvider();
    const useCase = new BeginSsoSignInUseCase(enabled(), provider, fakeSealer());

    await useCase.execute('//evil.example.com/');
    await useCase.execute(null);

    expect(provider.begin.mock.calls).toEqual([['/'], ['/']]);
  });
});

describe('SignOutSsoUseCase', () => {
  it('reports SSO off and keeps the key', async () => {
    const sealer = fakeSealer();

    expect(await new SignOutSsoUseCase(DISABLED, fakeProvider(), sealer).execute()).toEqual({
      enabled: false,
    });
    expect(sealer.rotateKey).not.toHaveBeenCalled();
  });

  it('rotates the session key and returns the provider logout URL', async () => {
    const sealer = fakeSealer();

    expect(await new SignOutSsoUseCase(enabled(), fakeProvider(), sealer).execute()).toEqual({
      enabled: true,
      endSessionUrl: END_SESSION_URL,
    });
    expect(sealer.rotateKey).toHaveBeenCalledTimes(1);
  });

  it('still signs out when the provider cannot be reached', async () => {
    const provider = fakeProvider();
    provider.endSessionUrl.mockRejectedValueOnce(new Error('unreachable'));
    const sealer = fakeSealer();

    expect(await new SignOutSsoUseCase(enabled(), provider, sealer).execute()).toEqual({
      enabled: true,
      endSessionUrl: null,
    });
    expect(sealer.rotateKey).toHaveBeenCalledTimes(1);
  });
});

describe('GetWebSsoSessionUseCase', () => {
  it('reports SSO off', () => {
    expect(new GetWebSsoSessionUseCase(DISABLED, fakeSealer()).execute(SESSION_TOKEN)).toEqual({
      enabled: false,
    });
  });

  it('names the signed-in user, or null without a valid session', () => {
    const sealer = fakeSealer();
    sealer.sealSession({ subject: 'alice-sub', name: 'Alice' }, 1);
    const useCase = new GetWebSsoSessionUseCase(enabled(), sealer);

    expect(useCase.execute(SESSION_TOKEN)).toEqual({ enabled: true, name: 'Alice' });
    expect(useCase.execute('forged')).toEqual({ enabled: true, name: null });
    expect(useCase.execute(null)).toEqual({ enabled: true, name: null });
  });
});
