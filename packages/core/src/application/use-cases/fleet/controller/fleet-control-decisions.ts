/**
 * Shared steps of the fleet controller (spec 155): turning a validated answer
 * into decision records, re-validating a stored decision against fresh
 * evidence, and expiring plans, holds and proposals past their end. Used by
 * the tick and by a person applying an Advisory proposal, so both enforce
 * under exactly the same rules.
 */

import { randomUUID } from 'node:crypto';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  type FleetControlDecision,
  type FleetControllerMode,
} from '../../../../domain/generated/output.js';
import {
  validateFleetControlAnswer,
  type ValidatedFleetControlAnswer,
} from '../../../../domain/shared/fleet-control-answer.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import type { FleetControlEvidence } from './fleet-control-evidence.js';
import { planExpiry } from './apply-fleet-control-decision.use-case.js';

export interface DecisionContext {
  batchId: string;
  mode: FleetControllerMode;
  evidence: FleetControlEvidence;
  now: Date;
}

function record(
  context: DecisionContext,
  kind: FleetControlDecisionKind,
  status: FleetControlDecisionStatus,
  rationale: string,
  fields: Partial<FleetControlDecision> = {}
): FleetControlDecision {
  return {
    id: randomUUID(),
    kind,
    batchId: context.batchId,
    status,
    mode: context.mode,
    rationale,
    evidenceFingerprint: context.evidence.fingerprint,
    createdAt: context.now,
    updatedAt: context.now,
    ...fields,
  };
}

/** A single decision that changes nothing, with the reason it was recorded. */
export function noActionDecision(
  context: DecisionContext,
  status: FleetControlDecisionStatus,
  rationale: string,
  failureReason?: string
): FleetControlDecision {
  return record(context, FleetControlDecisionKind.NoAction, status, rationale, {
    ...(failureReason !== undefined && { failureReason }),
  });
}

/** One decision per part of the answer — order, hold, retry — sharing the batch. */
export function decisionsFromAnswer(
  answer: ValidatedFleetControlAnswer,
  context: DecisionContext,
  status: FleetControlDecisionStatus
): FleetControlDecision[] {
  // Proposals expire like a plan would, so a person never applies a stale one.
  const proposalExpiry =
    status === FleetControlDecisionStatus.Proposed
      ? { expiresAt: planExpiry(context.evidence.policy, context.now) }
      : {};
  const decisions: FleetControlDecision[] = [];
  if (answer.admissionOrder) {
    decisions.push(
      record(context, FleetControlDecisionKind.AdmissionOrder, status, answer.rationale, {
        admissionOrder: answer.admissionOrder,
        ...proposalExpiry,
      })
    );
  }
  if (answer.hold) {
    decisions.push(
      record(context, FleetControlDecisionKind.Hold, status, answer.rationale, {
        holdScope: answer.hold.scope,
        ...(answer.hold.agentType !== undefined && { holdAgentType: answer.hold.agentType }),
        ...(answer.hold.repositoryPath !== undefined && {
          holdRepositoryPath: answer.hold.repositoryPath,
        }),
        holdMinutes: answer.hold.minutes,
        ...proposalExpiry,
      })
    );
  }
  if (answer.retries.length > 0) {
    decisions.push(
      record(context, FleetControlDecisionKind.Retry, status, answer.rationale, {
        retryFeatureIds: answer.retries.map((r) => r.featureId),
        retryAgentRunIds: answer.retries.map((r) => r.agentRunId),
        ...proposalExpiry,
      })
    );
  }
  return decisions;
}

/**
 * Is a stored decision still inside the candidate set the CURRENT evidence
 * allows? The decision is re-validated exactly as a fresh model answer would
 * be, so a proposal a person applies later is held to the same bounds.
 */
export function stillValid(
  decision: FleetControlDecision,
  evidence: FleetControlEvidence
): boolean {
  const answer = {
    rationale: decision.rationale,
    ...(decision.kind === FleetControlDecisionKind.AdmissionOrder && {
      admissionOrder: decision.admissionOrder ?? [],
    }),
    ...(decision.kind === FleetControlDecisionKind.Hold && {
      hold: {
        scope: decision.holdScope,
        ...(decision.holdAgentType !== undefined && { agentType: decision.holdAgentType }),
        ...(decision.holdRepositoryPath !== undefined && {
          repositoryPath: decision.holdRepositoryPath,
        }),
        minutes: decision.holdMinutes,
      },
    }),
    ...(decision.kind === FleetControlDecisionKind.Retry && {
      retryFeatureIds: decision.retryFeatureIds ?? [],
    }),
  };
  return validateFleetControlAnswer(answer, evidence.candidates).ok;
}

const EXPIRING_STATUSES = [FleetControlDecisionStatus.Applied, FleetControlDecisionStatus.Proposed];

/** Plans, holds and proposals whose end has passed become Expired. */
export async function expireDueDecisions(
  control: IFleetControlRepository,
  now: Date
): Promise<void> {
  const open = await control.listDecisions({
    kinds: [
      FleetControlDecisionKind.AdmissionOrder,
      FleetControlDecisionKind.Hold,
      FleetControlDecisionKind.Retry,
    ],
    statuses: EXPIRING_STATUSES,
  });
  for (const decision of open) {
    if (!decision.expiresAt || new Date(decision.expiresAt) > now) continue;
    // An applied retry has already happened; only its proposal can expire.
    if (
      decision.kind === FleetControlDecisionKind.Retry &&
      decision.status === FleetControlDecisionStatus.Applied
    ) {
      continue;
    }
    await control.updateDecision({
      ...decision,
      status: FleetControlDecisionStatus.Expired,
      updatedAt: now,
    });
  }
}

/**
 * The item with this exact id, or the one item whose id starts with it — so
 * the short ids the CLI prints can be typed back. Null when none or ambiguous.
 */
export function byIdOrPrefix<T extends { id: string }>(items: readonly T[], id: string): T | null {
  const exact = items.find((item) => item.id === id);
  if (exact) return exact;
  const matches = id.length > 0 ? items.filter((item) => item.id.startsWith(id)) : [];
  return matches.length === 1 ? matches[0] : null;
}
