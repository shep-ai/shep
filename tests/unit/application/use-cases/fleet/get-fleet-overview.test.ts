/**
 * GetFleetOverviewUseCase Unit Tests
 *
 * Verifies rollup count aggregation and circuit breaker tripping conditions.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { GetFleetOverviewUseCase } from '@/application/use-cases/fleet/get-fleet-overview.use-case.js';
import type { IFleetRepository } from '@/application/ports/output/repositories/fleet-repository.interface.js';
import type { FleetOverview } from '@/domain/generated/output.js';
import { createMockFleetRepository } from '../../../../helpers/fleet-repository.mock.js';
import {
  createMockSettingsRepository,
  type MockSettingsRepository,
} from '../../../../helpers/settings-repository.mock.js';
import { FleetBreakerTrigger } from '@/domain/generated/output.js';

/** The overview every test starts from; individual cases override counts. */
function overview(overrides: Partial<FleetOverview> = {}): FleetOverview {
  return {
    counts: {
      total: 50,
      cruising: 42,
      queued: 5,
      attentionNeeded: 3,
      failed: 0,
      waitingApproval: 2,
      blockedQuestions: 1,
    },
    circuitBreakerTripped: false,
    activeTriageCount: 3,
    consecutiveFailures: 0,
    timestamp: '2026-09-11T12:00:00Z',
    ...overrides,
  };
}

describe('GetFleetOverviewUseCase', () => {
  let useCase: GetFleetOverviewUseCase;
  let mockFleetRepo: IFleetRepository;
  let settingsRepo: MockSettingsRepository;

  beforeEach(() => {
    mockFleetRepo = {
      ...createMockFleetRepository(),
      getOverview: vi.fn(),
      listTriageItems: vi.fn(),
      getConsecutiveFailures: vi.fn(),
      getRollingFailureRate: vi.fn(),
    };
    settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue({ workflow: {} }),
    });
    useCase = new GetFleetOverviewUseCase(mockFleetRepo, settingsRepo);
  });

  it('should return overview with normal circuit breaker state when failures are below threshold', async () => {
    const baseOverview: FleetOverview = {
      counts: {
        total: 50,
        cruising: 42,
        queued: 5,
        attentionNeeded: 3,
        failed: 0,
        waitingApproval: 2,
        blockedQuestions: 1,
      },
      circuitBreakerTripped: false,
      activeTriageCount: 3,
      consecutiveFailures: 0,
      timestamp: '2026-09-11T12:00:00Z',
    };

    vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(baseOverview);
    vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(1);
    vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
      totalCompleted: 10,
      failedCount: 1,
      failureRatePercent: 10,
    });

    const result = await useCase.execute();

    expect(result.counts.total).toBe(50);
    expect(result.counts.cruising).toBe(42);
    expect(result.circuitBreakerTripped).toBe(false);
  });

  it('should trip the circuit breaker when consecutive failures reach threshold (default: 4)', async () => {
    vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
    vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(4);
    vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
      totalCompleted: 5,
      failedCount: 4,
      failureRatePercent: 80,
    });

    const result = await useCase.execute();

    expect(result.circuitBreakerTripped).toBe(true);
    expect(result.circuitBreakerReason).toContain('Consecutive failure threshold reached (4/4');
  });

  it('should trip the circuit breaker when rolling failure rate exceeds threshold (default: 25%)', async () => {
    vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
    vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(2); // not consecutive 4
    vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
      totalCompleted: 6,
      failedCount: 3,
      failureRatePercent: 50, // 50% > 25%
    });

    const result = await useCase.execute();

    expect(result.circuitBreakerTripped).toBe(true);
    expect(result.circuitBreakerReason).toContain('Failure rate threshold exceeded (50% > 25%');
  });

  // Regression for the review on #860: the counts were scoped but the breaker
  // metrics were called without the scope, so a scoped view could trip on
  // another repository's failures. This is the assertion that was missing.
  it('should pass the repository scope through to every scoped read', async () => {
    vi.mocked(mockFleetRepo.getOverview).mockResolvedValue({
      counts: {
        total: 10,
        cruising: 10,
        queued: 0,
        attentionNeeded: 0,
        failed: 0,
        waitingApproval: 0,
        blockedQuestions: 0,
      },
      circuitBreakerTripped: false,
      activeTriageCount: 0,
      consecutiveFailures: 0,
      timestamp: '2026-09-11T12:00:00Z',
    });
    vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(0);
    vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
      totalCompleted: 0,
      failedCount: 0,
      failureRatePercent: 0,
    });

    await useCase.execute('/repo/alpha');

    expect(mockFleetRepo.getOverview).toHaveBeenCalledWith('/repo/alpha');
    expect(mockFleetRepo.getConsecutiveFailures).toHaveBeenCalledWith('/repo/alpha', 15, undefined);
    expect(mockFleetRepo.getRollingFailureRate).toHaveBeenCalledWith('/repo/alpha', 15, undefined);
  });

  it('should leave the breaker metrics unscoped when no repository is supplied', async () => {
    vi.mocked(mockFleetRepo.getOverview).mockResolvedValue({
      counts: {
        total: 10,
        cruising: 10,
        queued: 0,
        attentionNeeded: 0,
        failed: 0,
        waitingApproval: 0,
        blockedQuestions: 0,
      },
      circuitBreakerTripped: false,
      activeTriageCount: 0,
      consecutiveFailures: 0,
      timestamp: '2026-09-11T12:00:00Z',
    });
    vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(0);
    vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
      totalCompleted: 0,
      failedCount: 0,
      failureRatePercent: 0,
    });

    await useCase.execute();

    // The third argument is the acknowledgement bound; undefined when the user
    // has never acknowledged a trip, which is the pre-existing behaviour.
    expect(mockFleetRepo.getConsecutiveFailures).toHaveBeenCalledWith(undefined, 15, undefined);
    expect(mockFleetRepo.getRollingFailureRate).toHaveBeenCalledWith(undefined, 15, undefined);
  });

  describe('reporting the pause', () => {
    const quietBreaker = () => {
      vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
      vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(0);
      vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
        totalCompleted: 0,
        failedCount: 0,
        failureRatePercent: 0,
      });
    };

    it('surfaces a recorded pause on the overview', async () => {
      quietBreaker();
      settingsRepo.load.mockResolvedValue({
        workflow: {
          queuePaused: { pausedAt: '2026-03-01T12:00:00Z', reason: 'Circuit breaker tripped' },
        },
      });

      const result = await useCase.execute();

      expect(result.queuePaused).toEqual({
        pausedAt: '2026-03-01T12:00:00Z',
        reason: 'Circuit breaker tripped',
      });
    });

    it('leaves the pause absent while the queue is draining', async () => {
      quietBreaker();

      const result = await useCase.execute();

      expect(result.queuePaused).toBeUndefined();
    });
  });

  /**
   * The maintainer's finding: the breaker read the whole 15-minute window, so
   * nothing recorded that the user had already looked. Resume was undone by the
   * next read — and on the web that read fires on every dashboard render and
   * every SSE agent event.
   */
  describe('only failures since the last acknowledgement can re-trip', () => {
    const tripping = () => {
      vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
      // Trips on the RATE branch, so the window is asserted on both metrics:
      // the consecutive counter returns early and would leave the second metric
      // uncalled.
      vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(2);
      vi.mocked(mockFleetRepo.getRollingFailureRate).mockResolvedValue({
        totalCompleted: 5,
        failedCount: 4,
        failureRatePercent: 80,
      });
    };

    it('narrows both metrics to runs that finished after the acknowledgement', async () => {
      tripping();
      const acknowledged = new Date('2026-03-01T12:00:00Z');
      settingsRepo.load.mockResolvedValue({
        workflow: { breakerAcknowledgedAt: acknowledged.toISOString() },
      });

      await useCase.execute();

      expect(mockFleetRepo.getConsecutiveFailures).toHaveBeenCalledWith(undefined, 15, {
        since: acknowledged,
      });
      expect(mockFleetRepo.getRollingFailureRate).toHaveBeenCalledWith(undefined, 15, {
        since: acknowledged,
      });
    });

    it('omits the bound entirely when the user has never acknowledged a trip', async () => {
      // No acknowledgement must read EXACTLY as it did before this existed, so
      // an existing install keeps its current behaviour.
      tripping();

      await useCase.execute();

      expect(mockFleetRepo.getConsecutiveFailures).toHaveBeenCalledWith(undefined, 15, undefined);
      expect(mockFleetRepo.getRollingFailureRate).toHaveBeenCalledWith(undefined, 15, undefined);
    });

    it('treats an unparseable acknowledgement as absent rather than going blind', async () => {
      tripping();
      settingsRepo.load.mockResolvedValue({ workflow: { breakerAcknowledgedAt: 'not-a-date' } });

      await useCase.execute();

      expect(mockFleetRepo.getConsecutiveFailures).toHaveBeenCalledWith(undefined, 15, undefined);
    });
  });

  /**
   * Spec 152: the breaker has a single automatic writer
   * (`EvaluateFleetBreakerUseCase`). A read that wrote made every dashboard
   * render a settings writer — and the breaker only ran when someone looked.
   */
  describe('the overview never writes', () => {
    const tripping = () => {
      vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
      vi.mocked(mockFleetRepo.getConsecutiveFailures).mockResolvedValue(4);
    };

    it('reports a live trip without writing, even with auto-pause on', async () => {
      tripping();
      settingsRepo.load.mockResolvedValue({ workflow: { circuitBreakerAutoPauseQueue: true } });

      const result = await useCase.execute();

      expect(result.circuitBreakerTripped).toBe(true);
      expect(result.circuitBreakerReason).toContain('Consecutive failure threshold reached (4/4');
      expect(settingsRepo.update).not.toHaveBeenCalled();
      expect(settingsRepo.recordBreakerTrip).not.toHaveBeenCalled();
    });

    it('reports a scoped trip without writing', async () => {
      tripping();

      const result = await useCase.execute('/repo/alpha');

      expect(result.circuitBreakerTripped).toBe(true);
      expect(settingsRepo.update).not.toHaveBeenCalled();
      expect(settingsRepo.recordBreakerTrip).not.toHaveBeenCalled();
    });
  });

  describe('reporting the recorded trip (spec 152)', () => {
    const trip = {
      trippedAt: '2026-12-15T10:00:00.000Z',
      reason: 'Consecutive failure threshold reached (4/4 runs failed in the last 15m)',
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
    };

    beforeEach(() => {
      vi.mocked(mockFleetRepo.getOverview).mockResolvedValue(overview());
    });

    it('reports an open trip', async () => {
      settingsRepo.load.mockResolvedValue({ workflow: { breakerTrip: trip } });

      expect((await useCase.execute()).breakerTrip).toEqual(trip);
    });

    it('omits a trip the user already acknowledged', async () => {
      settingsRepo.load.mockResolvedValue({
        workflow: { breakerTrip: trip, breakerAcknowledgedAt: '2026-12-15T10:05:00.000Z' },
      });

      expect((await useCase.execute()).breakerTrip).toBeUndefined();
    });

    it('omits the trip when none was recorded', async () => {
      expect((await useCase.execute()).breakerTrip).toBeUndefined();
    });
  });
});
