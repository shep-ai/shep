/**
 * Run Fleet Controller (spec 155)
 *
 * One controller tick, run by the daemon inside the fleet breaker's tick and
 * after it. The closure path:
 *
 *   flag on? → expire due plans/holds → interval elapsed? → observe the whole
 *   fleet → anything to choose? → ask the model (one turn, no tools, MCP off,
 *   agent type from settings) → validate against the candidate set → observe
 *   again and compare fingerprints → record Proposed (Advisory) or enforce
 *   (Autonomous) → one content-free telemetry event.
 *
 * Every refusal (Failed, Rejected, Stale) is recorded with its reason and
 * enforces nothing. Never throws: an error is logged by the caller's tick and
 * must not stop the breaker or other watchers.
 */

import { injectable, inject } from 'tsyringe';
import { randomUUID } from 'node:crypto';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetControllerTickOutcome,
  TelemetryEvent,
  type FleetControlDecision,
} from '../../../../domain/generated/output.js';
import type { ISettingsRepository } from '../../../ports/output/repositories/settings.repository.interface.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import type { IStructuredAgentCaller } from '../../../ports/output/agents/structured-agent-caller.interface.js';
import type { ITelemetry } from '../../../ports/output/services/telemetry.interface.js';
import { validateFleetControlAnswer } from '../../../../domain/shared/fleet-control-answer.js';
import { resolveFleetControllerPolicy } from '../../../../domain/shared/fleet-control-bounds.js';
import { AdmitQueuedFeaturesUseCase } from '../../features/capacity/admit-queued-features.use-case.js';
import { ObserveFleetForControlUseCase } from './observe-fleet-for-control.use-case.js';
import { ApplyFleetControlDecisionUseCase } from './apply-fleet-control-decision.use-case.js';
import {
  decisionsFromAnswer,
  expireDueDecisions,
  noActionDecision,
  type DecisionContext,
} from './fleet-control-decisions.js';
import type { FleetControlEvidence } from './fleet-control-evidence.js';
import {
  FLEET_CONTROL_SCHEMA,
  FLEET_CONTROL_TIMEOUT_MS,
  buildFleetControlPrompt,
} from './fleet-control-prompt.js';

const MS_PER_MINUTE = 60_000;
/** Fewer queued features than this leave no order to choose. */
const MIN_QUEUE_TO_ORDER = 2;

export const NOTHING_TO_DECIDE =
  'Nothing to decide: no failing scope to hold, no crashed run to retry and fewer than two queued features.';
export const STALE_RATIONALE = 'The fleet changed before the decision could be enforced.';
export const REJECTED_RATIONALE = 'The answer chose something outside the allowed candidates.';
export const FAILED_RATIONALE = 'The agent could not be asked.';

export interface FleetControllerTickResult {
  outcome: FleetControllerTickOutcome;
  decisions: FleetControlDecision[];
}

@injectable()
export class RunFleetControllerUseCase {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFleetControlRepository') private readonly control: IFleetControlRepository,
    @inject(ObserveFleetForControlUseCase) private readonly observe: ObserveFleetForControlUseCase,
    @inject('IStructuredAgentCaller') private readonly agent: IStructuredAgentCaller,
    @inject(ApplyFleetControlDecisionUseCase)
    private readonly apply: ApplyFleetControlDecisionUseCase,
    @inject('ITelemetry') private readonly telemetry: ITelemetry,
    @inject(AdmitQueuedFeaturesUseCase) private readonly admit: AdmitQueuedFeaturesUseCase
  ) {}

  async execute(now: Date = new Date()): Promise<FleetControllerTickResult> {
    const settings = await this.settings.load();
    if (settings?.featureFlags?.fleetController !== true) {
      return { outcome: FleetControllerTickOutcome.Disabled, decisions: [] };
    }

    await expireDueDecisions(this.control, now);

    // The interval is checked before observing, so a skipped tick costs two reads.
    const policy = resolveFleetControllerPolicy(await this.control.getPolicy(), now);
    const [last] = await this.control.listDecisions({ limit: 1 });
    const interval = policy.minDecisionIntervalMinutes * MS_PER_MINUTE;
    if (last && now.getTime() - new Date(last.createdAt).getTime() < interval) {
      return { outcome: FleetControllerTickOutcome.Skipped, decisions: [] };
    }

    const evidence = await this.observe.execute(now);

    const context: DecisionContext = {
      batchId: randomUUID(),
      mode: evidence.policy.mode,
      evidence,
      now,
    };

    const { candidates } = evidence;
    if (
      candidates.holds.length === 0 &&
      candidates.retries.length === 0 &&
      evidence.queue.length < MIN_QUEUE_TO_ORDER
    ) {
      return this.finish(FleetControllerTickOutcome.NoAction, evidence, [
        noActionDecision(context, FleetControlDecisionStatus.Applied, NOTHING_TO_DECIDE),
      ]);
    }

    let raw: unknown;
    try {
      raw = await this.agent.call<unknown>(
        buildFleetControlPrompt(evidence),
        FLEET_CONTROL_SCHEMA,
        {
          maxTurns: 1,
          tools: [],
          allowedTools: [],
          disableMcp: true,
          silent: true,
          timeout: FLEET_CONTROL_TIMEOUT_MS,
        }
      );
    } catch (error) {
      return this.finish(FleetControllerTickOutcome.Failed, evidence, [
        noActionDecision(
          context,
          FleetControlDecisionStatus.Failed,
          FAILED_RATIONALE,
          error instanceof Error ? error.constructor.name : typeof error
        ),
      ]);
    }

    const validated = validateFleetControlAnswer(raw, candidates);
    if (!validated.ok) {
      return this.finish(FleetControllerTickOutcome.Rejected, evidence, [
        noActionDecision(
          context,
          FleetControlDecisionStatus.Rejected,
          REJECTED_RATIONALE,
          validated.reason
        ),
      ]);
    }

    const proposed = decisionsFromAnswer(
      validated.answer,
      context,
      FleetControlDecisionStatus.Proposed
    );
    if (proposed.length === 0) {
      return this.finish(FleetControllerTickOutcome.NoAction, evidence, [
        noActionDecision(context, FleetControlDecisionStatus.Applied, validated.answer.rationale),
      ]);
    }

    // A model response is never an unconditional write: the fleet must still
    // be the one the model judged.
    const current = await this.observe.execute(now);
    if (current.fingerprint !== evidence.fingerprint) {
      return this.finish(FleetControllerTickOutcome.Stale, evidence, [
        noActionDecision(context, FleetControlDecisionStatus.Stale, STALE_RATIONALE),
      ]);
    }

    if (context.mode === FleetControllerMode.Advisory) {
      return this.finish(FleetControllerTickOutcome.Proposed, evidence, proposed);
    }

    const applied: FleetControlDecision[] = [];
    for (const decision of proposed) {
      applied.push(await this.apply.execute({ decision, policy: current.policy, now }));
    }
    const outcome = applied.every((d) => d.status === FleetControlDecisionStatus.Applied)
      ? FleetControllerTickOutcome.Applied
      : FleetControllerTickOutcome.Failed;
    // A new plan or released hold takes effect now, not at the next event.
    try {
      await this.admit.execute();
    } catch {
      // The next lifecycle event or sweep drains again.
    }
    return this.report(outcome, evidence, applied);
  }

  /** Store records that were not enforced, then report. */
  private async finish(
    outcome: FleetControllerTickOutcome,
    evidence: FleetControlEvidence,
    decisions: FleetControlDecision[]
  ): Promise<FleetControllerTickResult> {
    for (const decision of decisions) await this.control.createDecision(decision);
    return this.report(outcome, evidence, decisions);
  }

  private report(
    outcome: FleetControllerTickOutcome,
    evidence: FleetControlEvidence,
    decisions: FleetControlDecision[]
  ): FleetControllerTickResult {
    const [first] = decisions;
    this.telemetry.record(TelemetryEvent.FleetControllerDecided, {
      kind: first?.kind ?? FleetControlDecisionKind.NoAction,
      status: first?.status ?? FleetControlDecisionStatus.Applied,
      mode: evidence.policy.mode,
      queued: evidence.queue.length,
      holds: decisions.filter((d) => d.kind === FleetControlDecisionKind.Hold).length,
      retries: decisions
        .filter((d) => d.kind === FleetControlDecisionKind.Retry)
        .reduce((sum, d) => sum + (d.retryFeatureIds?.length ?? 0), 0),
    });
    return { outcome, decisions };
  }
}
