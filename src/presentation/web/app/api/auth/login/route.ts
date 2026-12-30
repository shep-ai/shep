/**
 * GET /api/auth/login — start a control-center sign-in (spec 156).
 *
 * Sends the browser to the OpenID Connect provider and keeps the sealed
 * sign-in attempt in a cookie only the callback receives. 404 with SSO off.
 */

import type { NextRequest } from 'next/server';
import type { BeginSsoSignInUseCase } from '@shepai/core/application/use-cases/web-sso/begin-sso-sign-in.use-case';
import { resolve } from '@/lib/server-container';
import {
  HTTP_FOUND,
  RETURN_TO_PARAM,
  readSsoRouteContext,
  redirectWithCookies,
  ssoRouteNotFound,
} from '@/lib/sso-route';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const sso = readSsoRouteContext();
  if (!sso) return ssoRouteNotFound();

  let result: Awaited<ReturnType<BeginSsoSignInUseCase['execute']>>;
  try {
    result = await resolve<BeginSsoSignInUseCase>('BeginSsoSignInUseCase').execute(
      request.nextUrl.searchParams.get(RETURN_TO_PARAM)
    );
  } catch {
    // Provider unreachable or its discovery document unusable.
    return redirectWithCookies(sso.errorUrl, HTTP_FOUND, []);
  }
  if (!result.enabled) return ssoRouteNotFound();

  return redirectWithCookies(result.authorizationUrl, HTTP_FOUND, [
    { ...sso.flowCookie, value: result.flowToken },
  ]);
}
