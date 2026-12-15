/**
 * Evaluate Fleet Breaker Use Case (spec 152)
 *
 * The single automatic writer of a fleet circuit breaker trip. It judges the
 * fleet-wide metrics and, when they trip and no trip is open, records the trip
 * — and parks the admission queue when auto-pause is on — through one guarded
 * settings write. Only the caller whose write lands announces the trip, so
 * concurrent evaluators (the failing worker, the daemon tick, other workers)
 * produce exactly one notification and one telemetry event.
 *
 * Triggered by the failing feature-agent worker before it drains the capacity
 * queue, and by the daemon's periodic watcher. It never resumes: releasing a
 * pause or acknowledging a trip stays a human act (`SetFleetQueuePauseUseCase`).
 *
 * Never throws — a breaker failure must not break the worker's failure path or
 * stop the daemon's other watchers.
 */

import { injectable, inject } from 'tsyringe';
import {
  NotificationEventType,
  NotificationSeverity,
  TelemetryEvent,
  type BreakerEvaluationSource,
  type FleetBreakerTrip,
  type FleetBreakerTrigger,
  type NotificationEvent,
} from '../../../domain/generated/output.js';
import type { IFleetRepository } from '../../ports/output/repositories/fleet-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import type { INotificationService } from '../../ports/output/services/notification-service.interface.js';
import type { ITelemetry } from '../../ports/output/services/telemetry.interface.js';
import type { ILogger } from '../../ports/output/services/logger.interface.js';
import {
  CIRCUIT_BREAKER_WINDOW_MINUTES,
  isBreakerTripOpen,
  resolveBreakerTrip,
  resolveCircuitBreakerSettings,
} from '../../../domain/shared/fleet-breaker.js';
import { readFleetBreakerVerdict } from './read-fleet-breaker-verdict.js';

export interface EvaluateFleetBreakerInput {
  source: BreakerEvaluationSource;
  /** Clock override for tests. */
  now?: Date;
}

export interface EvaluateFleetBreakerResult {
  /** The metrics trip the breaker right now. */
  tripped: boolean;
  /** This call recorded the trip (and announced it). */
  recorded: boolean;
  /** This call's recorded trip also parked the admission queue. */
  paused: boolean;
  /**
   * The trip open after this call — the one it recorded, or one another
   * process recorded earlier. Lets a long-lived process announce a trip a
   * detached worker recorded, since a worker's in-process notification
   * reaches no listener.
   */
  openTrip?: FleetBreakerTrip;
}

const NOTHING_RECORDED = { recorded: false, paused: false } as const;

@injectable()
export class EvaluateFleetBreakerUseCase {
  constructor(
    @inject('ISettingsRepository')
    private readonly settingsRepository: ISettingsRepository,
    @inject('IFleetRepository')
    private readonly fleetRepo: IFleetRepository,
    @inject('INotificationService')
    private readonly notifications: INotificationService,
    @inject('ITelemetry')
    private readonly telemetry: ITelemetry,
    @inject('ILogger')
    private readonly logger: ILogger
  ) {}

  async execute(input: EvaluateFleetBreakerInput): Promise<EvaluateFleetBreakerResult> {
    try {
      return await this.evaluate(input);
    } catch (error) {
      this.logger.error('Fleet breaker evaluation failed', {
        source: input.source,
        error: error instanceof Error ? error.message : String(error),
      });
      return { tripped: false, ...NOTHING_RECORDED };
    }
  }

  /**
   * Announce an open trip that this process did not record (no telemetry: the
   * recording process already counted it). Never throws.
   */
  async announce(trip: FleetBreakerTrip, now: Date = new Date()): Promise<void> {
    try {
      await this.notifyTrip(trip, now, undefined);
    } catch (error) {
      this.logger.error('Fleet breaker announcement failed', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async evaluate(input: EvaluateFleetBreakerInput): Promise<EvaluateFleetBreakerResult> {
    const settings = await this.settingsRepository.load();
    const existing = isBreakerTripOpen(settings) ? resolveBreakerTrip(settings) : undefined;
    const unchanged = (tripped: boolean): EvaluateFleetBreakerResult => ({
      tripped,
      ...NOTHING_RECORDED,
      ...(existing ? { openTrip: existing } : {}),
    });

    const policy = resolveCircuitBreakerSettings(settings);
    if (!policy.enabled) return unchanged(false);

    const { verdict, acknowledgedAt } = await readFleetBreakerVerdict(
      this.fleetRepo,
      settings,
      policy
    );
    if (!verdict.tripped || !verdict.trigger || !verdict.reason) return unchanged(false);
    if (existing) return unchanged(true);

    const now = input.now ?? new Date();
    const trip: FleetBreakerTrip = {
      trippedAt: now,
      reason: verdict.reason,
      trigger: verdict.trigger,
    };
    const pause = policy.autoPauseQueue ? { pausedAt: now, reason: verdict.reason } : undefined;

    const recorded = await this.settingsRepository.recordBreakerTrip({
      trip,
      ...(pause ? { pause } : {}),
      // Exactly as read: the guarded write compares it with the stored value,
      // so a resume that landed after this read makes the write lose.
      judgedAgainstAcknowledgedAt: settings?.workflow?.breakerAcknowledgedAt,
    });
    if (!recorded) return unchanged(true);

    const autoPaused = pause !== undefined;
    await this.notifyTrip(trip, now, acknowledgedAt);
    this.recordTelemetry(trip.trigger, input.source, autoPaused);
    return { tripped: true, recorded: true, paused: autoPaused, openTrip: trip };
  }

  private async notifyTrip(
    trip: FleetBreakerTrip,
    now: Date,
    acknowledgedAt: Date | undefined
  ): Promise<void> {
    const latest = await this.fleetRepo.getLatestFailure(
      CIRCUIT_BREAKER_WINDOW_MINUTES,
      acknowledgedAt ? { since: acknowledgedAt } : undefined
    );
    const event: NotificationEvent = {
      eventType: NotificationEventType.FleetBreakerTripped,
      agentRunId: latest?.agentRunId ?? '',
      featureId: latest?.featureId ?? '',
      featureName: latest?.featureName ?? '',
      message: trip.reason,
      severity: NotificationSeverity.Error,
      timestamp: now.toISOString(),
    };
    this.notifications.notify(event);
  }

  private recordTelemetry(
    trigger: FleetBreakerTrigger,
    source: BreakerEvaluationSource,
    autoPaused: boolean
  ): void {
    this.telemetry.record(TelemetryEvent.FleetBreakerTripped, { trigger, source, autoPaused });
  }
}
