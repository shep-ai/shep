/**
 * The background sync every long-running shep web process keeps going —
 * the `shep start` daemon (`_serve`) and `shep ui` alike:
 *
 * - data retention (spec 116)
 * Software-factory passes skip themselves while their feature flag is off.
 *
 * - Linear and Jira sync rules (spec 122)
 * - Notion knowledge sources (spec 125)
 * - scheduled discovery runs (spec 128)
 * - PR and CI status of features in review
 * - PR review comments (spec 124)
 * - shipped opportunities and their outcomes (spec 130)
 * - autopilot passes (spec 132)
 * - usage metrics: the daily heartbeat and sending the outbox (spec 133)
 * - the fleet circuit breaker, every minute (spec 152) — not behind a flag —
 *   followed in the same tick by the fleet controller (spec 155, flag-gated)
 *
 * PR status sync takes a cross-process lock and the telemetry flush leases
 * its batches, so running both processes at once is safe.
 */

import { container } from '@/infrastructure/di/container.js';
import { RetentionScheduler } from '@/infrastructure/services/maintenance/retention-scheduler.js';
import type { RunApprovalAuditUseCase } from '@/application/use-cases/approval-audit/run-approval-audit.use-case.js';
import { createDueWorkWatcher } from '@/infrastructure/services/scheduling/due-work-watcher.js';
import { createPrCommentWatcher } from '@/infrastructure/services/pr-sync/pr-comment-watcher.js';
import { createHourlyWatcher } from '@/infrastructure/services/scheduling/hourly-watcher.js';
import {
  announceTripsRecordedElsewhere,
  createFleetBreakerWatcher,
  thenRunIsolated,
} from '@/infrastructure/services/scheduling/fleet-breaker-watcher.js';
import {
  getPrSyncWatcher,
  initializePrSyncWatcher,
} from '@/infrastructure/services/pr-sync/pr-sync-watcher.service.js';
import { createTelemetryFlushWatcher } from '@/infrastructure/services/telemetry/telemetry-flush-watcher.js';
import { setTelemetryProcessKind } from '@/infrastructure/services/telemetry/node-telemetry-runtime.js';
import { BreakerEvaluationSource, TelemetryProcessKind } from '@/domain/generated/output.js';
import type { EvaluateFleetBreakerUseCase } from '@/application/use-cases/fleet/evaluate-fleet-breaker.use-case.js';
import type { RunFleetControllerUseCase } from '@/application/use-cases/fleet/controller/run-fleet-controller.use-case.js';
import { getExistingConnection } from '@/infrastructure/persistence/sqlite/connection.js';
import { PruneRetainedDataUseCase } from '@/application/use-cases/maintenance/prune-retained-data.use-case.js';
import type { SyncTrackerRulesUseCase } from '@/application/use-cases/trackers/sync-tracker-rules.use-case.js';
import type { SyncKnowledgeSourcesUseCase } from '@/application/use-cases/knowledge/sync-knowledge-sources.use-case.js';
import type { SyncDiscoveryUseCase } from '@/application/use-cases/discovery/sync-discovery.use-case.js';
import type { SyncPrCommentsUseCase } from '@/application/use-cases/pr-comments/sync-pr-comments.use-case.js';
import type { TrackOutcomesUseCase } from '@/application/use-cases/outcomes/track-outcomes.use-case.js';
import type { FlushTelemetryUseCase } from '@/application/use-cases/telemetry/flush-telemetry.use-case.js';
import type { RecordInstallHeartbeatUseCase } from '@/application/use-cases/telemetry/record-install-heartbeat.use-case.js';
import type { RunAutopilotUseCase } from '@/application/use-cases/autopilot/run-autopilot.use-case.js';
import type { IAgentRunRepository } from '@/application/ports/output/agents/agent-run-repository.interface.js';
import type { IFeatureRepository } from '@/application/ports/output/repositories/feature-repository.interface.js';
import type { INotificationService } from '@/application/ports/output/services/notification-service.interface.js';
import type { IGitPrService } from '@/application/ports/output/services/git-pr-service.interface.js';
import type { IGitForkService } from '@/application/ports/output/services/git-fork-service.interface.js';
import type { ILogger } from '@/application/ports/output/services/logger.interface.js';
import type { ITelemetry } from '@/application/ports/output/services/telemetry.interface.js';
import type { FeatureFlagKey } from '@/domain/shared/feature-flag-catalog.js';
import { isFeatureFlagOn } from './feature-flag-gate.js';

/**
 * Runs `job` only while `flag` is on. Checked on every pass, so turning an
 * area off in the web UI stops its pass without a restart (spec 135).
 */
function whenOn<Args extends unknown[]>(
  flag: FeatureFlagKey,
  job: (...args: Args) => Promise<unknown>
): (...args: Args) => Promise<unknown> {
  return (...args) => (isFeatureFlagOn(flag) ? job(...args) : Promise.resolve());
}

export interface BackgroundSync {
  stop(): void;
}

/** Starts the background sync; `label` prefixes errors written to stderr. */
export function startBackgroundSync(label: string): BackgroundSync {
  const report = (what: string) => (error: unknown) =>
    process.stderr.write(`[${label}] ${what} failed: ${String(error)}\n`);

  // Events this process records are attributed to the server, not a CLI run.
  setTelemetryProcessKind(TelemetryProcessKind.Daemon);

  const retention = new RetentionScheduler(
    () => container.resolve(PruneRetainedDataUseCase).execute(),
    report('data retention prune')
  );
  const trackers = createDueWorkWatcher(
    whenOn('trackers', (now: Date) =>
      container.resolve<SyncTrackerRulesUseCase>('SyncTrackerRulesUseCase').runDue(now)
    ),
    report('tracker sync')
  );
  const knowledge = createDueWorkWatcher(
    whenOn('knowledge', (now: Date) =>
      container.resolve<SyncKnowledgeSourcesUseCase>('SyncKnowledgeSourcesUseCase').runDue(now)
    ),
    report('knowledge sync')
  );
  const discovery = createDueWorkWatcher(
    whenOn('discovery', (now: Date) =>
      container.resolve<SyncDiscoveryUseCase>('SyncDiscoveryUseCase').runDue(now)
    ),
    report('discovery')
  );
  const audits = createDueWorkWatcher(
    whenOn('approvalAudit', (now: Date) =>
      container.resolve<RunApprovalAuditUseCase>('RunApprovalAuditUseCase').runDue(now)
    ),
    report('approval audit')
  );
  const prComments = createPrCommentWatcher(
    () => container.resolve<SyncPrCommentsUseCase>('SyncPrCommentsUseCase').runDue(),
    report('PR comment sync')
  );
  const outcomes = createHourlyWatcher(
    whenOn('outcomes', () => container.resolve<TrackOutcomesUseCase>('TrackOutcomesUseCase').run()),
    report('outcome tracking')
  );
  const autopilot = createHourlyWatcher(
    whenOn('autopilot', () =>
      container.resolve<RunAutopilotUseCase>('RunAutopilotUseCase').runAll()
    ),
    report('autopilot')
  );
  // Not wrapped in whenOn: the breaker is a safety mechanism, not a feature area.
  // A trip a detached worker recorded is announced here, where the in-app and
  // browser notification listeners live.
  // The fleet controller (spec 155) decides in the same tick, right after the
  // breaker has judged the fleet; its errors are reported on their own label.
  const breaker = createFleetBreakerWatcher(
    thenRunIsolated(
      announceTripsRecordedElsewhere(
        () =>
          container
            .resolve<EvaluateFleetBreakerUseCase>('EvaluateFleetBreakerUseCase')
            .execute({ source: BreakerEvaluationSource.Daemon }),
        (trip) =>
          container
            .resolve<EvaluateFleetBreakerUseCase>('EvaluateFleetBreakerUseCase')
            .announce(trip)
      ),
      whenOn('fleetController', () =>
        container.resolve<RunFleetControllerUseCase>('RunFleetControllerUseCase').execute()
      ),
      report('fleet controller')
    ),
    report('fleet breaker')
  );
  const telemetry = createTelemetryFlushWatcher(
    {
      heartbeat: () =>
        container.resolve<RecordInstallHeartbeatUseCase>('RecordInstallHeartbeatUseCase').execute(),
      flush: () => container.resolve<FlushTelemetryUseCase>('FlushTelemetryUseCase').execute(),
    },
    report('usage metrics')
  );
  initializePrSyncWatcher(
    container.resolve<IFeatureRepository>('IFeatureRepository'),
    container.resolve<IAgentRunRepository>('IAgentRunRepository'),
    container.resolve<IGitPrService>('IGitPrService'),
    container.resolve<INotificationService>('INotificationService'),
    undefined,
    getExistingConnection(),
    container.resolve<IGitForkService>('IGitForkService'),
    container.resolve<ILogger>('ILogger'),
    container.resolve<ITelemetry>('ITelemetry')
  );

  retention.start();
  trackers.start();
  knowledge.start();
  discovery.start();
  audits.start();
  prComments.start();
  outcomes.start();
  autopilot.start();
  telemetry.start();
  breaker.start();
  getPrSyncWatcher().start();

  return {
    stop() {
      retention.stop();
      trackers.stop();
      knowledge.stop();
      discovery.stop();
      audits.stop();
      prComments.stop();
      outcomes.stop();
      autopilot.stop();
      telemetry.stop();
      breaker.stop();
      getPrSyncWatcher().stop();
    },
  };
}
