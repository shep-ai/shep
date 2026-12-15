/**
 * Get Fleet Overview Use Case
 *
 * Aggregates overall health status across the fleet (cruising, queued, attention,
 * failed) and evaluates whether the fleet circuit breaker should trip based on
 * consecutive failures and the rolling failure rate.
 *
 * Following Clean Architecture:
 * - Application layer use case
 * - Port dependency: IFleetRepository
 */

import { injectable, inject } from 'tsyringe';
import type {
  FleetOverview,
  FleetCircuitBreakerSettings,
  FleetQueuePause,
} from '../../../domain/generated/output.js';
import type { IFleetRepository } from '../../ports/output/repositories/fleet-repository.interface.js';
import type { ISettingsRepository } from '../../ports/output/repositories/settings.repository.interface.js';
import { resolveFleetQueuePause } from '../../../domain/shared/parallel-feature-limit.js';
import { resolveCircuitBreakerSettings } from '../../../domain/shared/fleet-breaker.js';
import { readFleetBreakerVerdict } from './read-fleet-breaker-verdict.js';
import { SetFleetQueuePauseUseCase } from './set-fleet-queue-pause.use-case.js';

@injectable()
export class GetFleetOverviewUseCase {
  constructor(
    @inject('IFleetRepository')
    private readonly fleetRepo: IFleetRepository,
    @inject('ISettingsRepository')
    private readonly settingsRepository: ISettingsRepository,
    @inject(SetFleetQueuePauseUseCase)
    private readonly queuePause: SetFleetQueuePauseUseCase
  ) {}

  /**
   * Retrieves fleet overview and evaluates circuit breaker state.
   *
   * When the breaker trips and `autoPauseQueue` is set, this also parks the
   * admission queue — the behaviour the spec's RFC promised, which was weakened
   * to a status signal only while admission control was still unmerged. That
   * switch ships off, so by default the trip is reported and the pause is left
   * to `shep fleet pause`. Either way the trip is reported: a pause that cannot
   * be written must not turn a readable status into an error.
   *
   * @param repositoryPath Optional repository path to scope the fleet
   */
  async execute(repositoryPath?: string): Promise<FleetOverview> {
    const overview = await this.fleetRepo.getOverview(repositoryPath);

    // Read once: it answers both "is the queue parked" and "which failures has
    // the user already seen".
    const settings = await this.settingsRepository.load();

    // Reported on every path, including the disabled-breaker one: "the queue is
    // parked" is true whether the breaker put it there or the user ran
    // `shep fleet pause`, and the user needs to see it either way.
    overview.queuePaused = resolveFleetQueuePause(settings);

    const config = resolveCircuitBreakerSettings(settings);
    if (!config.enabled) {
      return overview;
    }

    const { verdict, consecutiveFailures } = await readFleetBreakerVerdict(
      this.fleetRepo,
      settings,
      config,
      repositoryPath
    );
    overview.consecutiveFailures = consecutiveFailures;

    if (verdict.tripped) {
      overview.circuitBreakerTripped = true;
      overview.circuitBreakerReason = verdict.reason;
      overview.queuePaused = await this.pauseQueueIfConfigured(
        config,
        verdict.reason ?? '',
        repositoryPath
      );
    }

    return overview;
  }

  /**
   * Park the admission queue, when the breaker is configured to, and report the
   * pause that is now in force.
   *
   * Returns the pause so the read that TRIPS the breaker also reports it. The
   * settings read at the top of `execute` happened before this write, so without
   * returning it the tripping read would say TRIPPED and show no PAUSED line —
   * the user would only learn the queue was parked on some later read.
   *
   * Idempotent at the use case, so the repeated reads a dashboard performs do
   * not rewrite settings or move the original `pausedAt`.
   */
  private async pauseQueueIfConfigured(
    config: FleetCircuitBreakerSettings,
    reason: string,
    repositoryPath?: string
  ): Promise<FleetQueuePause | undefined> {
    if (!config.autoPauseQueue) {
      return undefined;
    }

    // A SCOPED read must not park the fleet. `shep fleet status --repo <path>`
    // judges one repository, but the pause it would write is global — so one
    // repo's failures would stop work in every other repo. Report the trip and
    // leave the lever to the fleet-wide view (and to `shep fleet pause`).
    if (repositoryPath) {
      return undefined;
    }

    try {
      return (await this.queuePause.execute({ paused: true, reason })) ?? undefined;
    } catch {
      // The trip is still reported. Whatever broke the settings write is the
      // caller's next problem, and the next status read tries again.
      return undefined;
    }
  }
}
