/**
 * E2E — control-center single sign-on through a real browser (spec 156).
 *
 * Runs its own `shep ui` with the SHEP_OIDC_* variables against the in-process
 * test provider, so the cookies, redirects and the provider's login form are
 * the real ones a browser sees.
 */

import { test, expect } from '@playwright/test';
import {
  reserveFreePort,
  startTestOidcProvider,
  type TestOidcProvider,
} from '../../helpers/oidc/test-oidc-provider';
import { startShepUi, type ShepUiDaemon } from './helpers/shep-ui-daemon';

const CLIENT_ID = 'shep-e2e';
const ALICE = { id: 'alice', name: 'Alice Admin', groups: ['shep-admins'] };
const DEEP_LINK = '/settings';
const SIDEBAR_OPEN_COOKIE = 'shep-sidebar-open';
const FLOW_TIMEOUT_MS = 240_000;
const NAVIGATION_TIMEOUT_MS = 90_000;

test.describe.configure({ mode: 'serial' });

test.describe('control-center single sign-on', () => {
  let op: TestOidcProvider | undefined;
  let ui: ShepUiDaemon | undefined;

  test.beforeAll(async () => {
    test.setTimeout(FLOW_TIMEOUT_MS);
    const port = await reserveFreePort();
    op = await startTestOidcProvider({
      clients: [{ clientId: CLIENT_ID, redirectUri: `http://localhost:${port}/api/auth/callback` }],
      accounts: [ALICE],
    });
    ui = await startShepUi({
      port,
      env: {
        SHEP_OIDC_ISSUER: op.issuer,
        SHEP_OIDC_CLIENT_ID: CLIENT_ID,
        SHEP_PUBLIC_URL: `http://localhost:${port}`,
        SHEP_OIDC_REQUIRED_GROUP: 'shep-admins',
      },
    });
  });

  test.afterAll(async () => {
    await ui?.stop();
    await op?.close();
  });

  test('signs in from a deep link, shows the account and signs out', async ({ page, context }) => {
    test.setTimeout(FLOW_TIMEOUT_MS);
    if (!ui || !op) throw new Error('setup failed');
    const { baseUrl } = ui;
    const { issuer } = op;
    await context.addCookies([{ name: SIDEBAR_OPEN_COOKIE, value: 'true', url: baseUrl }]);

    await page.goto(`${baseUrl}${DEEP_LINK}`);
    await page.waitForURL(`${issuer}/interaction/**`, { timeout: NAVIGATION_TIMEOUT_MS });
    await page.getByLabel('Username').fill(ALICE.id);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.waitForURL(`${baseUrl}${DEEP_LINK}`, { timeout: NAVIGATION_TIMEOUT_MS });
    await expect(page.getByText(`Signed in as ${ALICE.name}`)).toBeVisible({
      timeout: NAVIGATION_TIMEOUT_MS,
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL(`${issuer}/session/end**`, { timeout: NAVIGATION_TIMEOUT_MS });

    // The session is gone: the next visit starts a new sign-in at the provider.
    const toProvider = page.waitForRequest((request) => request.url().startsWith(`${issuer}/auth`));
    await page.goto(`${baseUrl}${DEEP_LINK}`);
    await toProvider;
  });
});
