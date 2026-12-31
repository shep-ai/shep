/**
 * Read the control-center request-guard policy for this installation from the
 * environment and SHEP_HOME. Shared by the Next.js proxy and the HTTP
 * server's WebSocket upgrade path so both enforce the same policy.
 *
 * Throws when the per-install token cannot be read or created, or when single
 * sign-on is configured but invalid (spec 156); callers must fail closed.
 */

import {
  ALLOWED_HOSTS_ENV,
  ENV_FLAG_ON,
  REQUIRE_TOKEN_FOR_PAGES_ENV,
  WEB_PORT_ENV,
  parseAllowedHostsEnv,
  type GuardPolicy,
} from './request-guard';
import { getOrCreateWebAuthToken } from './web-auth-token.service';
import type { SsoEnv } from './sso-config';
import { currentSsoConfig } from './current-sso-config';
import { epochSeconds, openSession, sessionCookieName } from './sso-session';
import type { SsoGuardPolicy } from './request-guard-constants';

/** The SSO part of the policy; throws on an Invalid configuration (fail closed). */
function readSsoPolicy(env: SsoEnv): { sso: SsoGuardPolicy; publicHost: string } | null {
  const config = currentSsoConfig(env);
  if (!config) return null;
  const { publicOrigin, secureCookies } = config;
  return {
    sso: {
      publicOrigin,
      sessionCookieName: sessionCookieName(secureCookies),
      verifySession: (cookie) => openSession(cookie, epochSeconds()) !== null,
    },
    publicHost: new URL(publicOrigin).host,
  };
}

export function readGuardPolicy(env: SsoEnv = process.env): GuardPolicy {
  const rawPort = env[WEB_PORT_ENV];
  const parsedPort = rawPort === undefined ? Number.NaN : Number(rawPort);
  const ssoPolicy = readSsoPolicy(env);
  const extraHosts = parseAllowedHostsEnv(env[ALLOWED_HOSTS_ENV]);

  return {
    token: getOrCreateWebAuthToken(),
    port: Number.isInteger(parsedPort) ? parsedPort : null,
    extraHosts: ssoPolicy ? [...extraHosts, ssoPolicy.publicHost] : extraHosts,
    requireTokenForPages: env[REQUIRE_TOKEN_FOR_PAGES_ENV] === ENV_FLAG_ON,
    sso: ssoPolicy?.sso ?? null,
  };
}
