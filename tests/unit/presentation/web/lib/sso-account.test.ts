// @vitest-environment node

/**
 * getSsoAccount (spec 156): the root layout's server-side read of who is
 * signed in, from the session cookie the configuration names.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getSession = { execute: vi.fn() };
vi.mock('@/lib/server-container', () => ({
  resolve: (token: string) => {
    if (token !== 'GetWebSsoSessionUseCase') throw new Error(`Unknown token: ${token}`);
    return getSession;
  },
}));

const { getSsoAccount } = await import('@/lib/sso-account');

const SSO_ENV = ['SHEP_OIDC_ISSUER', 'SHEP_OIDC_CLIENT_ID', 'SHEP_PUBLIC_URL'];

beforeEach(() => {
  vi.clearAllMocks();
  for (const name of SSO_ENV) vi.stubEnv(name, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('getSsoAccount', () => {
  it('is null while SSO is off, without resolving anything', () => {
    expect(getSsoAccount(() => 'x')).toBeNull();
    expect(getSession.execute).not.toHaveBeenCalled();
  });

  it('reads the https session cookie and returns the account name', () => {
    vi.stubEnv('SHEP_OIDC_ISSUER', 'https://id.example.com');
    vi.stubEnv('SHEP_OIDC_CLIENT_ID', 'shep');
    vi.stubEnv('SHEP_PUBLIC_URL', 'https://shep.example.com');
    getSession.execute.mockReturnValue({ enabled: true, name: 'Alice' });
    const cookies: Record<string, string> = { '__Host-shep_sso': 'sealed' };

    expect(getSsoAccount((name) => cookies[name])).toEqual({ name: 'Alice' });
    expect(getSession.execute).toHaveBeenCalledWith('sealed');
  });

  it('is null when the configuration is broken (the proxy already answers 503)', () => {
    vi.stubEnv('SHEP_OIDC_ISSUER', 'https://id.example.com');

    expect(getSsoAccount(() => undefined)).toBeNull();
  });
});
