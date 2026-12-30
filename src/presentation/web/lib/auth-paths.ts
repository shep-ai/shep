/**
 * Control-center sign-in paths (spec 156), safe for client components: the
 * core constants module has no imports.
 */

import { AUTH_PUBLIC_PAGES } from '@shepai/core/infrastructure/services/web-auth/request-guard-constants';

export {
  AUTH_DENIED_PAGE,
  AUTH_ERROR_PAGE,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
} from '@shepai/core/infrastructure/services/web-auth/request-guard-constants';

/** The sign-in result pages, which render bare: no session, no app data. */
export function isAuthPage(pathname: string | null): boolean {
  return AUTH_PUBLIC_PAGES.some((page) => pathname === page || pathname === `${page}/`);
}
