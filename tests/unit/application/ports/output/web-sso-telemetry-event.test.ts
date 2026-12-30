/**
 * The web SSO sign-in event (spec 156) is content-free: an outcome enum and a
 * flag, never the subject, email, group names or issuer.
 */

import { describe, it, expect, expectTypeOf } from 'vitest';
import { SsoSignInOutcome, TelemetryEvent } from '@/domain/generated/output.js';
import type { TelemetryEventPropertyMap } from '@/application/ports/output/services/telemetry-events.js';

describe('web.sso.signin telemetry event', () => {
  it('has a stable wire name', () => {
    expect(TelemetryEvent.WebSsoSignIn).toBe('web.sso.signin');
  });

  it('names every sign-in outcome', () => {
    expect(Object.values(SsoSignInOutcome).sort()).toEqual(['denied-group', 'failed', 'succeeded']);
  });

  it('carries only the outcome and whether a group was required', () => {
    expectTypeOf<TelemetryEventPropertyMap[TelemetryEvent.WebSsoSignIn]>().toEqualTypeOf<{
      outcome: SsoSignInOutcome;
      groupRequired: boolean;
    }>();
  });
});
