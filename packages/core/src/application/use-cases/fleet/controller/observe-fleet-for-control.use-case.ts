/**
 * Observe Fleet For Control (spec 155)
 *
 * Reads the whole-fleet current view the controller decides on — the queue
 * with each feature's agent type and value, the capacity, active holds,
 * per-scope failure statistics, crashed runs, the audit disagreement rate —
 * and computes the candidate set and a fingerprint. Strings are capped before
 * they can reach a prompt.
 *
 * Read-only: it never writes. The tick observes once before asking the model
 * and once more before enforcing; a different fingerprint means the decision
 * is stale.
 */

import { injectable, inject } from 'tsyringe';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetTriageCategory,
} from '../../../../domain/generated/output.js';
import type { IFeatureRepository } from '../../../ports/output/repositories/feature-repository.interface.js';
import type { IAgentRunRepository } from '../../../ports/output/agents/agent-run-repository.interface.js';
import type { IFleetRepository } from '../../../ports/output/repositories/fleet-repository.interface.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import type { ISettingsRepository } from '../../../ports/output/repositories/settings.repository.interface.js';
import { CIRCUIT_BREAKER_WINDOW_MINUTES } from '../../../../domain/shared/fleet-breaker.js';
import {
  isFleetQueuePaused,
  resolveBreakerAcknowledgedAt,
} from '../../../../domain/shared/parallel-feature-limit.js';
import {
  holdCandidates,
  resolveFleetControllerPolicy,
  retryCandidates,
} from '../../../../domain/shared/fleet-control-bounds.js';
import { FeatureCapacityService } from '../../features/capacity/feature-capacity.service.js';
import { ListFleetTriageItemsUseCase } from '../list-fleet-triage-items.use-case.js';
import { GetApprovalAuditSummaryUseCase } from '../../approval-audit/get-approval-audit-summary.use-case.js';
import { ResolveFeatureValueHintsUseCase } from './resolve-feature-value-hints.use-case.js';
import {
  capText,
  type CrashEvidence,
  type FleetControlEvidence,
  type QueuedFeatureEvidence,
} from './fleet-control-evidence.js';

const MS_PER_MINUTE = 60_000;

@injectable()
export class ObserveFleetForControlUseCase {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFleetRepository') private readonly fleet: IFleetRepository,
    @inject('IFleetControlRepository') private readonly control: IFleetControlRepository,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject('IAgentRunRepository') private readonly runs: IAgentRunRepository,
    @inject(FeatureCapacityService) private readonly capacity: FeatureCapacityService,
    @inject(ListFleetTriageItemsUseCase) private readonly triage: ListFleetTriageItemsUseCase,
    @inject(ResolveFeatureValueHintsUseCase)
    private readonly hints: ResolveFeatureValueHintsUseCase,
    @inject(GetApprovalAuditSummaryUseCase)
    private readonly audits: GetApprovalAuditSummaryUseCase
  ) {}

  async execute(now: Date = new Date()): Promise<FleetControlEvidence> {
    const settings = await this.settings.load();
    const policy = resolveFleetControllerPolicy(await this.control.getPolicy(), now);
    const paused = isFleetQueuePaused(settings);
    const acknowledgedAt = resolveBreakerAcknowledgedAt(settings);
    const windowStart = new Date(now.getTime() - CIRCUIT_BREAKER_WINDOW_MINUTES * MS_PER_MINUTE);

    const [queue, snapshot, activeHolds, lifts, scopeStats, triage, appliedRetries, audit] =
      await Promise.all([
        this.queue(now),
        this.capacity.snapshot(),
        this.control.listActiveHolds(now),
        this.control.listLiftedHolds(windowStart),
        this.fleet.getScopedFailureStats(
          CIRCUIT_BREAKER_WINDOW_MINUTES,
          acknowledgedAt ? { since: acknowledgedAt } : undefined
        ),
        this.triage.execute(),
        this.control.listDecisions({
          kinds: [FleetControlDecisionKind.Retry],
          statuses: [FleetControlDecisionStatus.Applied],
        }),
        this.audits.execute({ now }).catch(() => undefined),
      ]);

    const crashes: CrashEvidence[] = [];
    const seen = new Set<string>();
    for (const item of triage) {
      if (item.category !== FleetTriageCategory.crash || !item.runId || seen.has(item.featureId)) {
        continue;
      }
      seen.add(item.featureId);
      crashes.push({
        featureId: item.featureId,
        featureName: capText(item.featureName),
        agentRunId: item.runId,
        reason: capText(item.reason),
      });
    }

    const priorRetriesByRun: Record<string, number> = {};
    for (const decision of appliedRetries) {
      for (const runId of decision.retryAgentRunIds ?? []) {
        priorRetriesByRun[runId] = (priorRetriesByRun[runId] ?? 0) + 1;
      }
    }

    const candidates = {
      queuedIds: queue.map((q) => q.id),
      holds: holdCandidates({
        stats: scopeStats,
        activeHolds,
        lifts: lifts.map((lift) => ({ ...lift, liftedAt: lift.liftedAt! })),
        bounds: policy,
      }),
      retries: retryCandidates({
        crashes: crashes.map(({ featureId, agentRunId }) => ({ featureId, agentRunId })),
        paused,
        priorRetriesByRun,
        bounds: policy,
      }),
      bounds: policy,
    };

    const fingerprint = JSON.stringify({
      paused,
      queue: queue.map((q) => [q.id, q.queuedAt.getTime()]),
      holds: activeHolds.map((h) => [h.id, new Date(h.expiresAt).getTime()]),
      crashes: crashes.map((c) => [c.featureId, c.agentRunId]),
      scopes: scopeStats
        .map((s) => [s.scope, s.agentType ?? s.repositoryPath ?? '', s.failures, s.completed])
        .sort((a, b) => String(a).localeCompare(String(b))),
    });

    return {
      observedAt: now,
      policy,
      paused,
      running: snapshot.running,
      limit: snapshot.limit,
      queue,
      activeHolds,
      scopeStats,
      crashes,
      ...(audit?.disagreementRate !== undefined && {
        auditDisagreementRate: audit.disagreementRate,
      }),
      candidates,
      fingerprint,
    };
  }

  private async queue(now: Date): Promise<QueuedFeatureEvidence[]> {
    const queued = await this.features.listQueued();
    const runIds = queued.map((f) => f.agentRunId).filter((id): id is string => !!id);
    const runs = runIds.length > 0 ? await this.runs.findByIds(runIds) : [];
    const agentByRun = new Map(runs.map((run) => [run.id, run.agentType]));
    const hints = await this.hints.execute(queued.map((f) => f.id));
    return queued.map((feature, index) => {
      const queuedAt = new Date(feature.queuedAt ?? now);
      const agentType = feature.agentRunId ? agentByRun.get(feature.agentRunId) : undefined;
      return {
        id: feature.id,
        name: capText(feature.name),
        ...(agentType !== undefined && { agentType }),
        repositoryPath: feature.repositoryPath,
        queuedAt,
        fifoPosition: index + 1,
        waitedMinutes: Math.max(
          0,
          Math.floor((now.getTime() - queuedAt.getTime()) / MS_PER_MINUTE)
        ),
        hint: hints.get(feature.id) ?? {},
      };
    });
  }
}
