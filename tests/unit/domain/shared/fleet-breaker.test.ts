import { describe, it, expect } from 'vitest';
import {
  CIRCUIT_BREAKER_MIN_SAMPLE_SIZE,
  CIRCUIT_BREAKER_WINDOW_MINUTES,
  DEFAULT_CIRCUIT_BREAKER_SETTINGS,
  isBreakerTripOpen,
  judgeFleetBreaker,
  resolveCircuitBreakerSettings,
} from '@/domain/shared/fleet-breaker.js';
import { FleetBreakerTrigger } from '@/domain/generated/output.js';
import type { FleetCircuitBreakerSettings, Settings } from '@/domain/generated/output.js';

const policy: FleetCircuitBreakerSettings = { ...DEFAULT_CIRCUIT_BREAKER_SETTINGS };

function settingsWith(workflow: Partial<Settings['workflow']>): Settings {
  return { workflow } as unknown as Settings;
}

describe('judgeFleetBreaker', () => {
  it('does not trip below both thresholds', () => {
    expect(
      judgeFleetBreaker(
        { consecutiveFailures: 3, rate: { totalCompleted: 10, failureRatePercent: 10 } },
        policy
      )
    ).toEqual({ tripped: false });
  });

  it('trips on consecutive failures with the exact reason text', () => {
    expect(judgeFleetBreaker({ consecutiveFailures: 4 }, policy)).toEqual({
      tripped: true,
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
      reason: `Consecutive failure threshold reached (4/4 runs failed in the last ${CIRCUIT_BREAKER_WINDOW_MINUTES}m)`,
    });
  });

  it('prefers the consecutive trigger when both would trip', () => {
    const verdict = judgeFleetBreaker(
      { consecutiveFailures: 5, rate: { totalCompleted: 10, failureRatePercent: 90 } },
      policy
    );
    expect(verdict.trigger).toBe(FleetBreakerTrigger.ConsecutiveFailures);
  });

  it('trips on the failure rate with the exact reason text', () => {
    expect(
      judgeFleetBreaker(
        { consecutiveFailures: 1, rate: { totalCompleted: 8, failureRatePercent: 37.5 } },
        policy
      )
    ).toEqual({
      tripped: true,
      trigger: FleetBreakerTrigger.FailureRate,
      reason: `Failure rate threshold exceeded (38% > 25% across 8 runs in the last ${CIRCUIT_BREAKER_WINDOW_MINUTES}m)`,
    });
  });

  it('needs the minimum sample before the rate can trip', () => {
    expect(
      judgeFleetBreaker(
        {
          consecutiveFailures: 0,
          rate: { totalCompleted: CIRCUIT_BREAKER_MIN_SAMPLE_SIZE - 1, failureRatePercent: 100 },
        },
        policy
      ).tripped
    ).toBe(false);
  });

  it('does not judge the rate when it was not read', () => {
    expect(judgeFleetBreaker({ consecutiveFailures: 0 }, policy)).toEqual({ tripped: false });
  });

  it('never trips while the policy is disabled', () => {
    expect(
      judgeFleetBreaker(
        { consecutiveFailures: 99, rate: { totalCompleted: 99, failureRatePercent: 100 } },
        { ...policy, enabled: false }
      )
    ).toEqual({ tripped: false });
  });
});

describe('resolveCircuitBreakerSettings', () => {
  it('turns auto-pause on for an install that never chose', () => {
    expect(resolveCircuitBreakerSettings(settingsWith({})).autoPauseQueue).toBe(true);
    expect(resolveCircuitBreakerSettings(null).autoPauseQueue).toBe(true);
  });

  it('respects an explicit false', () => {
    expect(
      resolveCircuitBreakerSettings(settingsWith({ circuitBreakerAutoPauseQueue: false }))
        .autoPauseQueue
    ).toBe(false);
  });

  it('keeps an explicit true', () => {
    expect(
      resolveCircuitBreakerSettings(settingsWith({ circuitBreakerAutoPauseQueue: true }))
        .autoPauseQueue
    ).toBe(true);
  });
});

describe('isBreakerTripOpen', () => {
  const trip = {
    trippedAt: new Date('2026-12-15T10:00:00.000Z'),
    reason: 'r',
    trigger: FleetBreakerTrigger.ConsecutiveFailures,
  };

  it('is false with no trip', () => {
    expect(isBreakerTripOpen(settingsWith({}))).toBe(false);
    expect(isBreakerTripOpen(null)).toBe(false);
  });

  it('is true with a trip and no acknowledgement', () => {
    expect(isBreakerTripOpen(settingsWith({ breakerTrip: trip }))).toBe(true);
  });

  it('is true when the trip came after the acknowledgement', () => {
    expect(
      isBreakerTripOpen(
        settingsWith({
          breakerTrip: trip,
          breakerAcknowledgedAt: new Date('2026-12-15T09:59:59.000Z'),
        })
      )
    ).toBe(true);
  });

  it('is false once acknowledged at or after the trip', () => {
    expect(
      isBreakerTripOpen(settingsWith({ breakerTrip: trip, breakerAcknowledgedAt: trip.trippedAt }))
    ).toBe(false);
    expect(
      isBreakerTripOpen(
        settingsWith({
          breakerTrip: trip,
          breakerAcknowledgedAt: new Date('2026-12-15T10:05:00.000Z'),
        })
      )
    ).toBe(false);
  });
});
