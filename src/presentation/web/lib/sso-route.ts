/**
 * Shared plumbing for the web SSO routes (spec 156). Cookie names, attributes
 * and the public URLs come from core (`sso-route-context`), the same source
 * the proxy uses; this only turns them into Next.js responses.
 */

import { NextResponse } from 'next/server';
import type { SsoCookie } from '@shepai/core/infrastructure/services/web-auth/sso-route-context';

export {
  readSsoRouteContext,
  type SsoRouteContext,
} from '@shepai/core/infrastructure/services/web-auth/sso-route-context';
export { RETURN_TO_PARAM } from '@shepai/core/infrastructure/services/web-auth/request-guard-constants';

/** A browser navigation that continues with GET (login, callback). */
export const HTTP_FOUND = 302;
/** After the logout POST: the next request must be a GET. */
export const HTTP_SEE_OTHER = 303;
const HTTP_NOT_FOUND = 404;

/** With SSO off the auth routes do not exist. */
export function ssoRouteNotFound(): NextResponse {
  return new NextResponse('Not Found', { status: HTTP_NOT_FOUND });
}

/** Redirect, setting each cookie (`value: ''` with a cleared descriptor deletes it). */
export function redirectWithCookies(
  location: string,
  status: number,
  cookies: readonly (SsoCookie & { value: string })[]
): NextResponse {
  const response = NextResponse.redirect(location, status);
  for (const { name, value, options } of cookies) response.cookies.set(name, value, options);
  return response;
}
