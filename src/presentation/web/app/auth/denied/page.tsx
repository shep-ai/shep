/**
 * /auth/denied — shown when a sign-in is not in the group the control center requires (spec 156).
 * Reachable without a session (GET only) and renders no data.
 */

import { SsoStatusCard, SsoStatusVariant } from '@/components/common/sso-status-card';

export default function SsoDeniedPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <SsoStatusCard variant={SsoStatusVariant.Denied} />
    </main>
  );
}
