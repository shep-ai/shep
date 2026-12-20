/**
 * Fleet controller answer validation (spec 155).
 *
 * Pure: a model's answer is untrusted data. It is accepted only when every id,
 * scope and number it names lies inside the deterministic candidate set the
 * policy computed for this tick; anything else is rejected with one reason and
 * nothing is enforced. The answer is never executed — it only selects among
 * candidates.
 *
 * Relative imports inside `domain/` carry no file extension (see LESSONS).
 */

import { AgentType, FleetHoldScope } from '../generated/output';
import {
  sameHoldScope,
  type FleetControllerBounds,
  type HoldCandidate,
  type RetryCandidate,
} from './fleet-control-bounds';
import { normalizeRepositoryPath } from './repository-path';

/** Longest rationale kept from a model answer. */
export const MAX_FLEET_CONTROL_RATIONALE_CHARS = 1000;

/** Why an answer was rejected; stored as the decision's failure reason. */
export const FleetControlAnswerRejection = {
  Malformed: 'malformed_answer',
  MissingRationale: 'missing_rationale',
  UnknownQueuedFeature: 'unknown_queued_feature',
  Duplicate: 'duplicate_id',
  UnknownHoldScope: 'unknown_hold_scope',
  HoldNotCandidate: 'hold_not_candidate',
  HoldTooLong: 'hold_duration_out_of_bounds',
  RetryNotCandidate: 'retry_not_candidate',
  TooManyRetries: 'too_many_retries',
} as const;

export type FleetControlAnswerRejection =
  (typeof FleetControlAnswerRejection)[keyof typeof FleetControlAnswerRejection];

/** What the model may choose from this tick. */
export interface FleetControlCandidates {
  queuedIds: readonly string[];
  holds: readonly HoldCandidate[];
  retries: readonly RetryCandidate[];
  bounds: Pick<FleetControllerBounds, 'holdMaxMinutes' | 'maxRetriesPerTick'>;
}

export interface ValidatedHold {
  scope: FleetHoldScope;
  agentType?: AgentType;
  repositoryPath?: string;
  minutes: number;
}

/** An answer whose every choice is a candidate. */
export interface ValidatedFleetControlAnswer {
  rationale: string;
  admissionOrder?: string[];
  hold?: ValidatedHold;
  retries: RetryCandidate[];
}

export type FleetControlAnswerResult =
  | { ok: true; answer: ValidatedFleetControlAnswer }
  | { ok: false; reason: FleetControlAnswerRejection };

class Rejected extends Error {
  constructor(readonly reason: FleetControlAnswerRejection) {
    super(reason);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Rejected(FleetControlAnswerRejection.Malformed);
  }
  if (new Set(value).size !== value.length)
    throw new Rejected(FleetControlAnswerRejection.Duplicate);
  return value;
}

function enumValue<E extends string>(values: readonly E[], value: unknown): E | undefined {
  return values.find((candidate) => candidate === value);
}

function validateHold(
  value: unknown,
  candidates: FleetControlCandidates
): ValidatedHold | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isRecord(value)) throw new Rejected(FleetControlAnswerRejection.Malformed);
  const scope = enumValue(Object.values(FleetHoldScope), value.scope);
  if (!scope) throw new Rejected(FleetControlAnswerRejection.UnknownHoldScope);
  const agentType =
    value.agentType === undefined
      ? undefined
      : enumValue(Object.values(AgentType), value.agentType);
  if (value.agentType !== undefined && agentType === undefined) {
    throw new Rejected(FleetControlAnswerRejection.HoldNotCandidate);
  }
  const repositoryPath =
    typeof value.repositoryPath === 'string'
      ? normalizeRepositoryPath(value.repositoryPath)
      : undefined;
  const key = {
    scope,
    ...(scope === FleetHoldScope.AgentType && agentType !== undefined && { agentType }),
    ...(scope === FleetHoldScope.Repository && repositoryPath !== undefined && { repositoryPath }),
  };
  if (!candidates.holds.some((candidate) => sameHoldScope(candidate, key))) {
    throw new Rejected(FleetControlAnswerRejection.HoldNotCandidate);
  }
  const minutes = value.minutes;
  if (
    typeof minutes !== 'number' ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > candidates.bounds.holdMaxMinutes
  ) {
    throw new Rejected(FleetControlAnswerRejection.HoldTooLong);
  }
  return { ...key, minutes };
}

export function validateFleetControlAnswer(
  raw: unknown,
  candidates: FleetControlCandidates
): FleetControlAnswerResult {
  try {
    if (!isRecord(raw)) throw new Rejected(FleetControlAnswerRejection.Malformed);
    const rationale = typeof raw.rationale === 'string' ? raw.rationale.trim() : '';
    if (rationale === '') throw new Rejected(FleetControlAnswerRejection.MissingRationale);

    const order = stringList(raw.admissionOrder);
    const queued = new Set(candidates.queuedIds);
    if (order?.some((id) => !queued.has(id))) {
      throw new Rejected(FleetControlAnswerRejection.UnknownQueuedFeature);
    }

    const hold = validateHold(raw.hold, candidates);

    const retryIds = stringList(raw.retryFeatureIds) ?? [];
    const retries = retryIds.map((id) => {
      const candidate = candidates.retries.find((retry) => retry.featureId === id);
      if (!candidate) throw new Rejected(FleetControlAnswerRejection.RetryNotCandidate);
      return candidate;
    });
    if (retries.length > candidates.bounds.maxRetriesPerTick) {
      throw new Rejected(FleetControlAnswerRejection.TooManyRetries);
    }

    return {
      ok: true,
      answer: {
        rationale: rationale.slice(0, MAX_FLEET_CONTROL_RATIONALE_CHARS),
        ...(order && order.length > 0 && { admissionOrder: order }),
        ...(hold && { hold }),
        retries,
      },
    };
  } catch (error) {
    if (error instanceof Rejected) return { ok: false, reason: error.reason };
    throw error;
  }
}
