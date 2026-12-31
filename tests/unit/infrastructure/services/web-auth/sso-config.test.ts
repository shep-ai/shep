/**
 * parseSsoConfig (spec 156): environment → Disabled | Enabled | Invalid.
 *
 * A typo must never mean "running unprotected", so any SHEP_OIDC_* variable
 * without the required set is Invalid, and problems name variables and rules
 * but never values (the secret must not reach a log or an error page).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  DEFAULT_OIDC_SCOPES,
  DEFAULT_SESSION_TTL_HOURS,
  OIDC_ENV,
  PUBLIC_URL_ENV,
  SSO_CALLBACK_PATH,
  SsoConfigKind,
  parseSsoConfig,
  type SsoConfigResult,
} from '@/infrastructure/services/web-auth/sso-config.js';
import { DEFAULT_GROUPS_CLAIM } from '@/domain/shared/sso-group-admission.js';

const SECRET = 's3cr3t-value-that-must-not-leak';

const REQUIRED = {
  [OIDC_ENV.Issuer]: 'https://id.example.com/realms/shep',
  [OIDC_ENV.ClientId]: 'shep-box1',
  [PUBLIC_URL_ENV]: 'https://box1.example.com',
};

const noFile = vi.fn((): string => {
  throw new Error('no file reads expected');
});

function parse(
  env: Record<string, string>,
  readFile: (path: string) => string = noFile
): SsoConfigResult {
  return parseSsoConfig(env, readFile);
}

function problemsOf(result: SsoConfigResult): string[] {
  if (result.kind !== SsoConfigKind.Invalid)
    throw new Error(`expected invalid, got ${result.kind}`);
  return result.problems;
}

function configOf(result: SsoConfigResult) {
  if (result.kind !== SsoConfigKind.Enabled) {
    throw new Error(`expected enabled, got ${JSON.stringify(result)}`);
  }
  return result.config;
}

describe('parseSsoConfig — disabled', () => {
  it('is disabled when no SSO variable is set', () => {
    expect(parse({}).kind).toBe(SsoConfigKind.Disabled);
  });

  it('is disabled when only SHEP_PUBLIC_URL is set (it is not an SSO switch on its own)', () => {
    expect(parse({ [PUBLIC_URL_ENV]: 'https://box1.example.com' }).kind).toBe(
      SsoConfigKind.Disabled
    );
  });

  it('treats empty and whitespace-only values as unset', () => {
    expect(parse({ [OIDC_ENV.Issuer]: '', [OIDC_ENV.ClientId]: '   ' }).kind).toBe(
      SsoConfigKind.Disabled
    );
  });
});

describe('parseSsoConfig — enabled', () => {
  it('applies the defaults', () => {
    const config = configOf(parse(REQUIRED));
    expect(config).toEqual({
      issuer: 'https://id.example.com/realms/shep',
      clientId: 'shep-box1',
      clientSecret: null,
      scopes: DEFAULT_OIDC_SCOPES,
      requiredGroup: null,
      groupsClaim: DEFAULT_GROUPS_CLAIM,
      sessionTtlSeconds: DEFAULT_SESSION_TTL_HOURS * 3600,
      publicOrigin: 'https://box1.example.com',
      redirectUri: `https://box1.example.com${SSO_CALLBACK_PATH}`,
      secureCookies: true,
    });
  });

  it('keeps the issuer exactly as given (it must match the ID token iss claim)', () => {
    const config = configOf(parse({ ...REQUIRED, [OIDC_ENV.Issuer]: 'https://tenant.auth0.com/' }));
    expect(config.issuer).toBe('https://tenant.auth0.com/');
  });

  it('normalises a trailing slash and a port on the public URL', () => {
    const config = configOf(
      parse({ ...REQUIRED, [PUBLIC_URL_ENV]: 'https://Box1.example.com:8443/' })
    );
    expect(config.publicOrigin).toBe('https://box1.example.com:8443');
    expect(config.redirectUri).toBe(`https://box1.example.com:8443${SSO_CALLBACK_PATH}`);
  });

  it('reads the optional settings', () => {
    const config = configOf(
      parse({
        ...REQUIRED,
        [OIDC_ENV.ClientSecret]: SECRET,
        [OIDC_ENV.Scopes]: 'openid  email groups',
        [OIDC_ENV.RequiredGroup]: ' shep-admins ',
        [OIDC_ENV.GroupsClaim]: 'realm_access.roles',
        [OIDC_ENV.SessionTtlHours]: '24',
      })
    );
    expect(config.clientSecret).toBe(SECRET);
    expect(config.scopes).toEqual(['openid', 'email', 'groups']);
    expect(config.requiredGroup).toBe('shep-admins');
    expect(config.groupsClaim).toBe('realm_access.roles');
    expect(config.sessionTtlSeconds).toBe(24 * 3600);
  });

  it('reads and trims the client secret from a file', () => {
    const readFile = vi.fn(() => `${SECRET}\n`);
    const config = configOf(
      parse({ ...REQUIRED, [OIDC_ENV.ClientSecretFile]: '/run/secrets/oidc' }, readFile)
    );
    expect(readFile).toHaveBeenCalledWith('/run/secrets/oidc');
    expect(config.clientSecret).toBe(SECRET);
  });

  it.each(['http://localhost:4050', 'http://127.0.0.1:4050', 'http://[::1]:4050'])(
    'allows plain http for the loopback public URL %s, without Secure cookies',
    (url) => {
      const config = configOf(parse({ ...REQUIRED, [PUBLIC_URL_ENV]: url }));
      expect(config.secureCookies).toBe(false);
    }
  );

  it('allows a plain http issuer on loopback (a local provider)', () => {
    const config = configOf(parse({ ...REQUIRED, [OIDC_ENV.Issuer]: 'http://localhost:5556/dex' }));
    expect(config.issuer).toBe('http://localhost:5556/dex');
  });
});

describe('parseSsoConfig — invalid', () => {
  it('names every missing required variable when any SSO variable is set', () => {
    const problems = problemsOf(parse({ [OIDC_ENV.RequiredGroup]: 'shep-admins' }));
    expect(problems.join('\n')).toContain(OIDC_ENV.Issuer);
    expect(problems.join('\n')).toContain(OIDC_ENV.ClientId);
    expect(problems.join('\n')).toContain(PUBLIC_URL_ENV);
  });

  it.each([
    [
      'a non-https public URL off loopback',
      { [PUBLIC_URL_ENV]: 'http://box1.example.com' },
      PUBLIC_URL_ENV,
    ],
    ['a public URL with a path', { [PUBLIC_URL_ENV]: 'https://example.com/shep' }, PUBLIC_URL_ENV],
    ['a public URL with a query', { [PUBLIC_URL_ENV]: 'https://example.com/?a=1' }, PUBLIC_URL_ENV],
    ['a public URL that is not a URL', { [PUBLIC_URL_ENV]: 'box1' }, PUBLIC_URL_ENV],
    [
      'a non-https issuer off loopback',
      { [OIDC_ENV.Issuer]: 'http://id.example.com' },
      OIDC_ENV.Issuer,
    ],
    ['an issuer that is not a URL', { [OIDC_ENV.Issuer]: 'id.example.com' }, OIDC_ENV.Issuer],
    ['scopes without openid', { [OIDC_ENV.Scopes]: 'email profile' }, OIDC_ENV.Scopes],
    ['a TTL of 0', { [OIDC_ENV.SessionTtlHours]: '0' }, OIDC_ENV.SessionTtlHours],
    ['a TTL of 169', { [OIDC_ENV.SessionTtlHours]: '169' }, OIDC_ENV.SessionTtlHours],
    ['a fractional TTL', { [OIDC_ENV.SessionTtlHours]: '1.5' }, OIDC_ENV.SessionTtlHours],
    ['a TTL that is not a number', { [OIDC_ENV.SessionTtlHours]: 'abc' }, OIDC_ENV.SessionTtlHours],
  ])('rejects %s', (_name, override, variable) => {
    const problems = problemsOf(parse({ ...REQUIRED, ...override }));
    expect(problems.some((p) => p.includes(variable))).toBe(true);
  });

  it('rejects a client secret given both inline and as a file', () => {
    const problems = problemsOf(
      parse({ ...REQUIRED, [OIDC_ENV.ClientSecret]: SECRET, [OIDC_ENV.ClientSecretFile]: '/s' })
    );
    expect(problems.join('\n')).toContain(OIDC_ENV.ClientSecretFile);
  });

  it('rejects an unreadable or empty secret file', () => {
    const unreadable = vi.fn(() => {
      throw new Error(`ENOENT ${SECRET}`);
    });
    expect(
      problemsOf(parse({ ...REQUIRED, [OIDC_ENV.ClientSecretFile]: '/s' }, unreadable)).join('\n')
    ).toContain(OIDC_ENV.ClientSecretFile);
    expect(
      problemsOf(
        parse(
          { ...REQUIRED, [OIDC_ENV.ClientSecretFile]: '/s' },
          vi.fn(() => ' \n')
        )
      ).join('\n')
    ).toContain(OIDC_ENV.ClientSecretFile);
  });

  it('never puts a configured value into a problem', () => {
    const result = parse(
      {
        [OIDC_ENV.Issuer]: `http://${SECRET}.example.com`,
        [OIDC_ENV.ClientSecret]: SECRET,
        [OIDC_ENV.ClientSecretFile]: `/${SECRET}`,
        [OIDC_ENV.SessionTtlHours]: SECRET,
        [PUBLIC_URL_ENV]: `http://${SECRET}.example.com/path`,
      },
      vi.fn(() => {
        throw new Error(SECRET);
      })
    );
    expect(problemsOf(result).join('\n')).not.toContain(SECRET);
  });
});
