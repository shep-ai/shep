/**
 * Who is signed in through single sign-on (spec 156), for the root layout.
 * Server-only. null while SSO is off — or misconfigured, which the proxy has
 * already answered with 503, so the layout never renders an account then.
 */

import type { GetWebSsoSessionUseCase } from '@shepai/core/application/use-cases/web-sso/get-web-sso-session.use-case';
import type { SsoAccount } from '@/hooks/sso-account-context';
import { resolve } from '@/lib/server-container';
import { readSsoRouteContext } from '@/lib/sso-route';

export function getSsoAccount(readCookie: (name: string) => string | undefined): SsoAccount | null {
  try {
    const sso = readSsoRouteContext();
    if (!sso) return null;
    const session = resolve<GetWebSsoSessionUseCase>('GetWebSsoSessionUseCase').execute(
      readCookie(sso.sessionCookieName) ?? null
    );
    return session.enabled ? { name: session.name } : null;
  } catch {
    return null;
  }
}
