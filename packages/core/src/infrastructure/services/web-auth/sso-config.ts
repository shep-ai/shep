/**
 * Web single sign-on configuration (spec 156).
 *
 * OpenID Connect sign-in for the control center is configured only through
 * environment variables, read when the daemon starts, next to SHEP_BIND_HOST.
 * A misconfiguration therefore cannot lock the operator out through the UI,
 * and the client secret never enters the database.
 *
 * Dependency-free on purpose (Node built-ins and domain/shared only): the
 * proxy and the WebSocket upgrade listener read it outside the DI container,
 * as they do the install token.
 *
 * `parseSsoConfig` never fails silently: any SHEP_OIDC_* variable without the
 * full required set is Invalid, and callers refuse to serve. Problems name
 * variables and rules, never values, so the secret cannot reach a log.
 */

import { readFileSync } from 'node:fs';
import { DEFAULT_GROUPS_CLAIM } from '../../../domain/shared/sso-group-admission';
import { LOOPBACK_HOSTNAMES } from './request-guard-constants';

/** Environment variables that configure OpenID Connect sign-in. */
export const OIDC_ENV = {
  Issuer: 'SHEP_OIDC_ISSUER',
  ClientId: 'SHEP_OIDC_CLIENT_ID',
  ClientSecret: 'SHEP_OIDC_CLIENT_SECRET',
  ClientSecretFile: 'SHEP_OIDC_CLIENT_SECRET_FILE',
  Scopes: 'SHEP_OIDC_SCOPES',
  RequiredGroup: 'SHEP_OIDC_REQUIRED_GROUP',
  GroupsClaim: 'SHEP_OIDC_GROUPS_CLAIM',
  SessionTtlHours: 'SHEP_OIDC_SESSION_TTL_HOURS',
} as const;

/** Browser-facing base URL of this install; the redirect URI is derived from it. */
export const PUBLIC_URL_ENV = 'SHEP_PUBLIC_URL';

/** Path the provider redirects back to after sign-in. */
export const SSO_CALLBACK_PATH = '/api/auth/callback';

/** Scopes requested when SHEP_OIDC_SCOPES is unset. */
export const DEFAULT_OIDC_SCOPES: readonly string[] = ['openid', 'profile', 'email'];

/** The scope that makes an OAuth request an OpenID Connect one. */
const OPENID_SCOPE = 'openid';

/** Session lifetime when SHEP_OIDC_SESSION_TTL_HOURS is unset. */
export const DEFAULT_SESSION_TTL_HOURS = 12;

/** Inclusive bounds for SHEP_OIDC_SESSION_TTL_HOURS (one hour to one week). */
export const SESSION_TTL_HOURS_RANGE = { min: 1, max: 168 } as const;

const SECONDS_PER_HOUR = 3600;
const HTTPS_PROTOCOL = 'https:';
const HTTP_PROTOCOL = 'http:';
const ROOT_PATHNAME = '/';
const SCOPE_SEPARATOR = /\s+/;

/** The three states a configuration can be in. */
export const SsoConfigKind = {
  Disabled: 'disabled',
  Enabled: 'enabled',
  Invalid: 'invalid',
} as const;
export type SsoConfigKind = (typeof SsoConfigKind)[keyof typeof SsoConfigKind];

/** A complete, validated SSO configuration. */
export interface SsoConfig {
  /** Issuer exactly as configured; it must equal the ID token's `iss`. */
  issuer: string;
  clientId: string;
  /** null for a public client (PKCE only). */
  clientSecret: string | null;
  scopes: readonly string[];
  /** null admits every user the provider authenticates. */
  requiredGroup: string | null;
  /** Claim name or dot path holding the user's groups. */
  groupsClaim: string;
  sessionTtlSeconds: number;
  /** `scheme://host[:port]` of SHEP_PUBLIC_URL, lower-cased, no trailing slash. */
  publicOrigin: string;
  redirectUri: string;
  /** Whether cookies carry Secure and the __Host- prefix (https public URL). */
  secureCookies: boolean;
}

export type SsoConfigResult =
  | { kind: typeof SsoConfigKind.Disabled }
  | { kind: typeof SsoConfigKind.Enabled; config: SsoConfig }
  | { kind: typeof SsoConfigKind.Invalid; problems: string[] };

/** The environment, as a plain map (process.env satisfies it). */
export type SsoEnv = Readonly<Record<string, string | undefined>>;

/** The one wording for a rejected configuration, shared by the daemon and the proxy. */
export function ssoMisconfiguredMessage(problems: readonly string[]): string {
  return `Single sign-on is misconfigured: ${problems.join(' ')}`;
}

/**
 * The configuration when SSO is on, null when it is off. Throws on an
 * Invalid result, so no caller can mistake a typo for "SSO off" (fail closed).
 */
export function enabledSsoConfig(result: SsoConfigResult): SsoConfig | null {
  if (result.kind === SsoConfigKind.Invalid) {
    throw new Error(ssoMisconfiguredMessage(result.problems));
  }
  return result.kind === SsoConfigKind.Enabled ? result.config : null;
}

type ReadSecretFile = (path: string) => string;

const defaultReadSecretFile: ReadSecretFile = (path) => readFileSync(path, 'utf8');

function value(env: SsoEnv, name: string): string | null {
  const raw = env[name]?.trim();
  if (!raw) return null;
  return raw;
}

function isLoopbackHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return (LOOPBACK_HOSTNAMES as readonly string[]).includes(bare);
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** A URL Shep may talk to or send browsers to: https, or http on loopback only. */
function checkTransport(url: URL, name: string, problems: string[]): boolean {
  if (url.protocol === HTTPS_PROTOCOL) return true;
  if (url.protocol === HTTP_PROTOCOL && isLoopbackHost(url.hostname)) return true;
  problems.push(`${name} must use https (plain http is allowed only for localhost).`);
  return false;
}

function parseIssuer(raw: string | null, problems: string[]): string | null {
  if (raw === null) {
    problems.push(`${OIDC_ENV.Issuer} is required when single sign-on is configured.`);
    return null;
  }
  const url = parseUrl(raw);
  if (!url) {
    problems.push(`${OIDC_ENV.Issuer} must be an absolute URL.`);
    return null;
  }
  return checkTransport(url, OIDC_ENV.Issuer, problems) ? raw : null;
}

function parsePublicUrl(
  raw: string | null,
  problems: string[]
): { origin: string; secure: boolean } | null {
  if (raw === null) {
    problems.push(`${PUBLIC_URL_ENV} is required when single sign-on is configured.`);
    return null;
  }
  const url = parseUrl(raw);
  if (!url) {
    problems.push(`${PUBLIC_URL_ENV} must be an absolute URL such as https://shep.example.com.`);
    return null;
  }
  if (url.pathname !== ROOT_PATHNAME || url.search || url.hash) {
    problems.push(`${PUBLIC_URL_ENV} must be an origin (scheme://host[:port]) without a path.`);
    return null;
  }
  if (!checkTransport(url, PUBLIC_URL_ENV, problems)) return null;
  return { origin: url.origin, secure: url.protocol === HTTPS_PROTOCOL };
}

function parseClientSecret(
  env: SsoEnv,
  readSecretFile: ReadSecretFile,
  problems: string[]
): string | null {
  const inline = value(env, OIDC_ENV.ClientSecret);
  const file = value(env, OIDC_ENV.ClientSecretFile);
  if (inline !== null && file !== null) {
    problems.push(`Set ${OIDC_ENV.ClientSecret} or ${OIDC_ENV.ClientSecretFile}, not both.`);
    return null;
  }
  if (file === null) return inline;

  let content: string;
  try {
    content = readSecretFile(file).trim();
  } catch {
    problems.push(`${OIDC_ENV.ClientSecretFile} names a file that could not be read.`);
    return null;
  }
  if (!content) {
    problems.push(`${OIDC_ENV.ClientSecretFile} names an empty file.`);
    return null;
  }
  return content;
}

function parseScopes(raw: string | null, problems: string[]): readonly string[] {
  if (raw === null) return DEFAULT_OIDC_SCOPES;
  const scopes = raw.split(SCOPE_SEPARATOR).filter(Boolean);
  if (!scopes.includes(OPENID_SCOPE)) {
    problems.push(`${OIDC_ENV.Scopes} must include "${OPENID_SCOPE}".`);
  }
  return scopes;
}

function parseTtlSeconds(raw: string | null, problems: string[]): number {
  if (raw === null) return DEFAULT_SESSION_TTL_HOURS * SECONDS_PER_HOUR;
  const hours = Number(raw);
  const { min, max } = SESSION_TTL_HOURS_RANGE;
  if (!Number.isInteger(hours) || hours < min || hours > max) {
    problems.push(
      `${OIDC_ENV.SessionTtlHours} must be a whole number of hours from ${min} to ${max}.`
    );
  }
  return hours * SECONDS_PER_HOUR;
}

/**
 * Read the SSO configuration from the environment.
 *
 * Disabled when no SHEP_OIDC_* variable is set. SHEP_PUBLIC_URL alone does not
 * switch SSO on.
 */
export function parseSsoConfig(
  env: SsoEnv = process.env,
  readSecretFile: ReadSecretFile = defaultReadSecretFile
): SsoConfigResult {
  const anyOidcSet = Object.values(OIDC_ENV).some((name) => value(env, name) !== null);
  if (!anyOidcSet) return { kind: SsoConfigKind.Disabled };

  const problems: string[] = [];
  const issuer = parseIssuer(value(env, OIDC_ENV.Issuer), problems);
  const clientId = value(env, OIDC_ENV.ClientId);
  if (clientId === null) {
    problems.push(`${OIDC_ENV.ClientId} is required when single sign-on is configured.`);
  }
  const publicUrl = parsePublicUrl(value(env, PUBLIC_URL_ENV), problems);
  const clientSecret = parseClientSecret(env, readSecretFile, problems);
  const scopes = parseScopes(value(env, OIDC_ENV.Scopes), problems);
  const sessionTtlSeconds = parseTtlSeconds(value(env, OIDC_ENV.SessionTtlHours), problems);

  if (problems.length > 0 || issuer === null || clientId === null || publicUrl === null) {
    return { kind: SsoConfigKind.Invalid, problems };
  }

  return {
    kind: SsoConfigKind.Enabled,
    config: {
      issuer,
      clientId,
      clientSecret,
      scopes,
      requiredGroup: value(env, OIDC_ENV.RequiredGroup),
      groupsClaim: value(env, OIDC_ENV.GroupsClaim) ?? DEFAULT_GROUPS_CLAIM,
      sessionTtlSeconds,
      publicOrigin: publicUrl.origin,
      redirectUri: `${publicUrl.origin}${SSO_CALLBACK_PATH}`,
      secureCookies: publicUrl.secure,
    },
  };
}
