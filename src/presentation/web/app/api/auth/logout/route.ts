/**
 * POST /api/auth/logout — sign the control center out (spec 156).
 *
 * Ends every browser session (the session key rotates), clears this
 * browser's cookie and continues to the provider's logout when it has one.
 * The request guard holds this POST to a valid session and an allowed
 * Origin, so a foreign page cannot sign the user out. 404 with SSO off.
 */

import type { SignOutSsoUseCase } from '@shepai/core/application/use-cases/web-sso/sign-out-sso.use-case';
import { resolve } from '@/lib/server-container';
import {
  HTTP_SEE_OTHER,
  readSsoRouteContext,
  redirectWithCookies,
  ssoRouteNotFound,
} from '@/lib/sso-route';

export const dynamic = 'force-dynamic';

const HOME_PATH = '/';

export async function POST() {
  const sso = readSsoRouteContext();
  if (!sso) return ssoRouteNotFound();

  const result = await resolve<SignOutSsoUseCase>('SignOutSsoUseCase').execute();
  if (!result.enabled) return ssoRouteNotFound();

  return redirectWithCookies(result.endSessionUrl ?? sso.url(HOME_PATH), HTTP_SEE_OTHER, [
    { ...sso.clearedSessionCookie, value: '' },
  ]);
}
