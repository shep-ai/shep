/**
 * EvaluateFleetBreakerUseCase (spec 152)
 *
 * The single automatic writer of a breaker trip. Judges the fleet-wide
 * metrics, records a trip through the guarded settings write, and announces it
 * only when that write lands — so concurrent evaluators announce once.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import { EvaluateFleetBreakerUseCase } from '@/application/use-cases/fleet/evaluate-fleet-breaker.use-case.js';
import {
  BreakerEvaluationSource,
  FleetBreakerTrigger,
  NotificationEventType,
  NotificationSeverity,
  TelemetryEvent,
} from '@/domain/generated/output.js';
import type { NotificationEvent, Settings } from '@/domain/generated/output.js';
import type { ITelemetry } from '@/application/ports/output/services/telemetry.interface.js';
import type { ILogger } from '@/application/ports/output/services/logger.interface.js';
import {
  createMockSettingsRepository,
  type MockSettingsRepository,
} from '../../../../helpers/settings-repository.mock.js';
import {
  createMockFleetRepository,
  type MockFleetRepository,
} from '../../../../helpers/fleet-repository.mock.js';

const NOW = new Date('2026-12-15T12:00:00.000Z');

function settings(workflow: Partial<Settings['workflow']> = {}): Settings {
  return { workflow } as unknown as Settings;
}

describe('EvaluateFleetBreakerUseCase', () => {
  let settingsRepo: MockSettingsRepository;
  let fleetRepo: MockFleetRepository;
  let notifications: { notify: Mock<(event: NotificationEvent) => void> };
  let telemetry: { record: Mock<ITelemetry['record']> };
  let logger: { [K in keyof ILogger]: Mock<ILogger[K]> };
  let useCase: EvaluateFleetBreakerUseCase;

  const tripOnConsecutive = () => fleetRepo.getConsecutiveFailures.mockResolvedValue(4);

  beforeEach(() => {
    settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue(settings()),
      recordBreakerTrip: vi.fn().mockResolvedValue(true),
    });
    fleetRepo = createMockFleetRepository({
      getLatestFailure: vi
        .fn()
        .mockResolvedValue({ agentRunId: 'run-9', featureId: 'feat-9', featureName: 'Login' }),
    });
    notifications = { notify: vi.fn() };
    telemetry = { record: vi.fn() };
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    useCase = new EvaluateFleetBreakerUseCase(
      settingsRepo,
      fleetRepo,
      notifications,
      telemetry,
      logger
    );
  });

  it('does nothing when the breaker does not trip', async () => {
    const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(result).toEqual({ tripped: false, recorded: false, paused: false });
    expect(settingsRepo.recordBreakerTrip).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(telemetry.record).not.toHaveBeenCalled();
  });

  it('records the trip with a pause, announces it once and records telemetry', async () => {
    tripOnConsecutive();

    const result = await useCase.execute({ source: BreakerEvaluationSource.Worker, now: NOW });

    expect(result).toMatchObject({ tripped: true, recorded: true, paused: true });
    expect(settingsRepo.recordBreakerTrip).toHaveBeenCalledWith({
      trip: {
        trippedAt: NOW,
        reason: expect.stringContaining('Consecutive failure threshold reached (4/4'),
        trigger: FleetBreakerTrigger.ConsecutiveFailures,
      },
      pause: { pausedAt: NOW, reason: expect.stringContaining('Consecutive failure') },
      judgedAgainstAcknowledgedAt: undefined,
    });
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: NotificationEventType.FleetBreakerTripped,
        severity: NotificationSeverity.Error,
        agentRunId: 'run-9',
        featureId: 'feat-9',
        featureName: 'Login',
        message: expect.stringContaining('Consecutive failure threshold reached'),
      })
    );
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.FleetBreakerTripped, {
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
      source: BreakerEvaluationSource.Worker,
      autoPaused: true,
    });
  });

  it('judges against the acknowledgement it read', async () => {
    tripOnConsecutive();
    settingsRepo.load.mockResolvedValue(
      settings({ breakerAcknowledgedAt: '2026-12-15T11:00:00.000Z' as unknown as Date })
    );

    await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(fleetRepo.getConsecutiveFailures).toHaveBeenCalledWith(undefined, 15, {
      since: new Date('2026-12-15T11:00:00.000Z'),
    });
    expect(settingsRepo.recordBreakerTrip).toHaveBeenCalledWith(
      expect.objectContaining({ judgedAgainstAcknowledgedAt: '2026-12-15T11:00:00.000Z' })
    );
  });

  it('does not write while a recorded trip is still open', async () => {
    tripOnConsecutive();
    settingsRepo.load.mockResolvedValue(
      settings({
        breakerTrip: {
          trippedAt: new Date('2026-12-15T11:50:00.000Z'),
          reason: 'r',
          trigger: FleetBreakerTrigger.ConsecutiveFailures,
        },
      })
    );

    const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(result).toMatchObject({ tripped: true, recorded: false, paused: false });
    expect(settingsRepo.recordBreakerTrip).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('stays silent when another evaluator won the write', async () => {
    tripOnConsecutive();
    settingsRepo.recordBreakerTrip.mockResolvedValue(false);

    const result = await useCase.execute({ source: BreakerEvaluationSource.Worker, now: NOW });

    expect(result).toMatchObject({ tripped: true, recorded: false, paused: false });
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(telemetry.record).not.toHaveBeenCalled();
  });

  it('records the trip without a pause when auto-pause is off', async () => {
    tripOnConsecutive();
    settingsRepo.load.mockResolvedValue(settings({ circuitBreakerAutoPauseQueue: false }));

    const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(result).toMatchObject({ tripped: true, recorded: true, paused: false });
    expect(settingsRepo.recordBreakerTrip.mock.calls[0][0].pause).toBeUndefined();
    expect(telemetry.record).toHaveBeenCalledWith(
      TelemetryEvent.FleetBreakerTripped,
      expect.objectContaining({ autoPaused: false })
    );
    expect(notifications.notify).toHaveBeenCalledTimes(1);
  });

  it('trips on the rolling failure rate', async () => {
    fleetRepo.getConsecutiveFailures.mockResolvedValue(1);
    fleetRepo.getRollingFailureRate.mockResolvedValue({
      totalCompleted: 8,
      failedCount: 4,
      failureRatePercent: 50,
    });

    await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(settingsRepo.recordBreakerTrip.mock.calls[0][0].trip.trigger).toBe(
      FleetBreakerTrigger.FailureRate
    );
  });

  it('announces without a run link when no failure can be found', async () => {
    tripOnConsecutive();
    fleetRepo.getLatestFailure.mockResolvedValue(null);

    await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

    expect(notifications.notify).toHaveBeenCalledWith(
      expect.objectContaining({ agentRunId: '', featureId: '', featureName: '' })
    );
  });

  it('never throws: a failing port resolves unrecorded and logs once', async () => {
    settingsRepo.load.mockRejectedValue(new Error('disk gone'));

    const result = await useCase.execute({ source: BreakerEvaluationSource.Worker, now: NOW });

    expect(result).toEqual({ tripped: false, recorded: false, paused: false });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  describe('the open trip, for a process that did not record it', () => {
    const recorded = {
      trippedAt: new Date('2026-12-15T11:50:00.000Z'),
      reason: 'Consecutive failure threshold reached (4/4 runs failed in the last 15m)',
      trigger: FleetBreakerTrigger.ConsecutiveFailures,
    };

    it('reports the trip it just recorded as the open trip', async () => {
      tripOnConsecutive();

      const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

      expect(result.openTrip).toMatchObject({ trippedAt: NOW });
    });

    it('reports a trip another process recorded', async () => {
      settingsRepo.load.mockResolvedValue(settings({ breakerTrip: recorded }));

      const result = await useCase.execute({ source: BreakerEvaluationSource.Daemon, now: NOW });

      expect(result.recorded).toBe(false);
      expect(result.openTrip).toEqual(recorded);
    });

    it('announces an open trip without recording telemetry again', async () => {
      await useCase.announce(recorded);

      expect(notifications.notify).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: NotificationEventType.FleetBreakerTripped,
          message: recorded.reason,
          featureId: 'feat-9',
        })
      );
      expect(telemetry.record).not.toHaveBeenCalled();
    });
  });
});
