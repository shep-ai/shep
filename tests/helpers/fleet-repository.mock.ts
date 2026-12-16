/**
 * Fleet Repository Mock
 *
 * One definition of the IFleetRepository test double, so a new port method is
 * a one-line change here (LESSONS: "A port method addition should be a
 * one-line change, not fifteen").
 *
 * Defaults are the empty answers: no failures, nothing finished, nothing to
 * triage. Tests override what they care about.
 */

import { vi, type Mock } from 'vitest';
import type { IFleetRepository } from '@/application/ports/output/repositories/fleet-repository.interface.js';

/** Every IFleetRepository method as a vitest mock. */
export type MockFleetRepository = {
  [K in keyof IFleetRepository]: Mock;
};

export function createMockFleetRepository(
  overrides: Partial<MockFleetRepository> = {}
): MockFleetRepository {
  return {
    getOverview: vi.fn(),
    listTriageItems: vi.fn().mockResolvedValue([]),
    getConsecutiveFailures: vi.fn().mockResolvedValue(0),
    getRollingFailureRate: vi
      .fn()
      .mockResolvedValue({ totalCompleted: 0, failedCount: 0, failureRatePercent: 0 }),
    getLatestFailure: vi.fn().mockResolvedValue(null),
    getScopedFailureStats: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}
