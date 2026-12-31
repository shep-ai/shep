/**
 * The single sign-on configuration of the running process (spec 156), for
 * the code that runs per request outside the DI container: the Next.js proxy
 * and the auth routes. The parse (which may read a secret file) runs again
 * only when an SSO variable changes.
 */

import {
  OIDC_ENV,
  PUBLIC_URL_ENV,
  enabledSsoConfig,
  parseSsoConfig,
  type SsoConfig,
  type SsoConfigResult,
  type SsoEnv,
} from './sso-config';

let cache: { key: string; result: SsoConfigResult } | null = null;

/** SSO configuration when on, null when off; throws when misconfigured. */
export function currentSsoConfig(env: SsoEnv = process.env): SsoConfig | null {
  const key = JSON.stringify([...Object.values(OIDC_ENV), PUBLIC_URL_ENV].map((name) => env[name]));
  if (cache?.key !== key) cache = { key, result: parseSsoConfig(env) };
  return enabledSsoConfig(cache.result);
}
