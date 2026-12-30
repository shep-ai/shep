/**
 * /auth/error — shown when a sign-in could not be completed (spec 156).
 * Reachable without a session (GET only) and renders no data.
 */

import { SsoStatusCard, SsoStatusVariant } from '@/components/common/sso-status-card';

export default function SsoErrorPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <SsoStatusCard variant={SsoStatusVariant.Error} />
    </main>
  );
}
