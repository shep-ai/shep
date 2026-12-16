/**
 * Apply Fleet Control Decision (spec 155)
 *
 * Enforces ONE validated decision, and only through the controller's own
 * records and the existing retry path:
 *
 *  - AdmissionOrder: becomes the active plan (the previous one expires); the
 *    capacity drain reads it through FleetAdmissionPolicy.
 *  - Hold: writes a FleetAdmissionHold capped at holdMaxMinutes.
 *  - Retry: drives RetryFailedFleetFeaturesUseCase, which refuses a paused
 *    fleet and resumes only crashed runs.
 *
 * Its authority ends there: it never resumes a pause, writes settings or
 * limits, or approves a gate (see controller-authority.architecture.test.ts).
 * A decision that throws while enforcing is recorded Failed with the error's
 * class name only.
 */

import { injectable, inject } from 'tsyringe';
import { randomUUID } from 'node:crypto';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  type FleetAdmissionHold,
  type FleetControlDecision,
  type FleetControllerPolicy,
} from '../../../../domain/generated/output.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import { RetryFailedFleetFeaturesUseCase } from '../retry-failed-fleet-features.use-case.js';
import { capText } from './fleet-control-evidence.js';

const MS_PER_MINUTE = 60_000;
/** An admission plan outlives two decision intervals, then FIFO returns. */
export const PLAN_LIFETIME_INTERVALS = 2;

export interface ApplyFleetControlDecisionInput {
  decision: FleetControlDecision;
  policy: FleetControllerPolicy;
  now: Date;
  /** True when the decision is already stored (an Advisory proposal a person applies). */
  persisted?: boolean;
}

export function planExpiry(policy: FleetControllerPolicy, now: Date): Date {
  return new Date(
    now.getTime() + PLAN_LIFETIME_INTERVALS * policy.minDecisionIntervalMinutes * MS_PER_MINUTE
  );
}

@injectable()
export class ApplyFleetControlDecisionUseCase {
  constructor(
    @inject('IFleetControlRepository') private readonly control: IFleetControlRepository,
    @inject(RetryFailedFleetFeaturesUseCase)
    private readonly retry: RetryFailedFleetFeaturesUseCase
  ) {}

  async execute(input: ApplyFleetControlDecisionInput): Promise<FleetControlDecision> {
    const { policy, now } = input;
    let result: FleetControlDecision;
    try {
      result = await this.enforce(input.decision, policy, now);
    } catch (error) {
      result = {
        ...input.decision,
        status: FleetControlDecisionStatus.Failed,
        failureReason: error instanceof Error ? error.constructor.name : typeof error,
        updatedAt: now,
      };
    }
    if (input.persisted) await this.control.updateDecision(result);
    else await this.control.createDecision(result);
    return result;
  }

  private async enforce(
    decision: FleetControlDecision,
    policy: FleetControllerPolicy,
    now: Date
  ): Promise<FleetControlDecision> {
    const applied = {
      ...decision,
      status: FleetControlDecisionStatus.Applied,
      appliedAt: now,
      updatedAt: now,
    };

    switch (decision.kind) {
      case FleetControlDecisionKind.AdmissionOrder: {
        await this.supersedeActivePlans(decision.id, now);
        return { ...applied, expiresAt: planExpiry(policy, now) };
      }
      case FleetControlDecisionKind.Hold: {
        const minutes = Math.min(
          decision.holdMinutes ?? policy.holdMaxMinutes,
          policy.holdMaxMinutes
        );
        const hold: FleetAdmissionHold = {
          id: randomUUID(),
          scope: decision.holdScope!,
          ...(decision.holdAgentType !== undefined && { agentType: decision.holdAgentType }),
          ...(decision.holdRepositoryPath !== undefined && {
            repositoryPath: decision.holdRepositoryPath,
          }),
          reason: capText(decision.rationale),
          decisionId: decision.id,
          expiresAt: new Date(now.getTime() + minutes * MS_PER_MINUTE),
          createdAt: now,
          updatedAt: now,
        };
        await this.control.createHold(hold);
        return { ...applied, holdId: hold.id, holdMinutes: minutes, expiresAt: hold.expiresAt };
      }
      case FleetControlDecisionKind.Retry: {
        const outcome = await this.retry.execute({ featureIds: decision.retryFeatureIds ?? [] });
        return {
          ...applied,
          retryResult: JSON.stringify({
            retried: outcome.retried.map((r) => r.featureId),
            failed: outcome.failures.map((f) => ({ featureId: f.featureId, reason: f.reason })),
            ...(outcome.blockedReason && { blockedReason: outcome.blockedReason }),
          }),
        };
      }
      default:
        return applied;
    }
  }

  private async supersedeActivePlans(keepId: string, now: Date): Promise<void> {
    const plans = await this.control.listDecisions({
      kinds: [FleetControlDecisionKind.AdmissionOrder],
      statuses: [FleetControlDecisionStatus.Applied],
    });
    for (const plan of plans) {
      if (plan.id === keepId) continue;
      await this.control.updateDecision({
        ...plan,
        status: FleetControlDecisionStatus.Expired,
        updatedAt: now,
      });
    }
  }
}
