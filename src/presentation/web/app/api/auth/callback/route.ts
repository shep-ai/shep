/**
 * GET /api/auth/callback — the provider's redirect back (spec 156).
 *
 * The sign-in attempt cookie is single-use: it is cleared on every outcome.
 * An admitted user gets the session cookie and lands where they were going;
 * a user outside the required group sees /auth/denied, anything else
 * /auth/error. 404 with SSO off.
 */

import type { NextRequest } from 'next/server';
import { SsoSignInOutcome } from '@shepai/core/domain/generated/output';
import type { CompleteSsoSignInUseCase } from '@shepai/core/application/use-cases/web-sso/complete-sso-sign-in.use-case';
import { resolve } from '@/lib/server-container';
import {
  HTTP_FOUND,
  readSsoRouteContext,
  redirectWithCookies,
  ssoRouteNotFound,
} from '@/lib/sso-route';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const sso = readSsoRouteContext();
  if (!sso) return ssoRouteNotFound();

  // Behind a reverse proxy the request URL is the internal one; the token
  // exchange must name the redirect URI exactly as registered.
  const result = await resolve<CompleteSsoSignInUseCase>('CompleteSsoSignInUseCase').execute({
    callbackUrl: `${sso.redirectUri}${request.nextUrl.search}`,
    flowToken: request.cookies.get(sso.flowCookie.name)?.value ?? null,
  });
  if (!result.enabled) return ssoRouteNotFound();

  const clearFlow = { ...sso.clearedFlowCookie, value: '' };
  if (result.outcome === SsoSignInOutcome.Succeeded) {
    return redirectWithCookies(sso.url(result.returnTo), HTTP_FOUND, [
      clearFlow,
      { ...sso.sessionCookie(result.sessionMaxAgeSeconds), value: result.sessionToken },
    ]);
  }
  const page = result.outcome === SsoSignInOutcome.DeniedGroup ? sso.deniedUrl : sso.errorUrl;
  return redirectWithCookies(page, HTTP_FOUND, [clearFlow]);
}
