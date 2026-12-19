/**
 * Fleet controller bounds and candidates (spec 155).
 *
 * Pure: the policy defaults and ranges, and the deterministic candidate sets a
 * model may choose from — which scopes may be held and which crashed runs may
 * be retried. The model never widens these; the answer validator
 * (`fleet-control-answer.ts`) rejects anything outside them.
 *
 * Relative imports inside `domain/` carry no file extension (see LESSONS).
 */

import { FleetControllerMode, FleetHoldScope } from '../generated/output';
import type { AgentType, FleetControllerPolicy } from '../generated/output';
import { normalizeRepositoryPath } from './repository-path';

/** The tunable part of the policy: every field but identity, mode and timestamps. */
export type FleetControllerBounds = Omit<
  FleetControllerPolicy,
  'id' | 'mode' | 'createdAt' | 'updatedAt' | 'deletedAt'
>;

export const DEFAULT_FLEET_CONTROLLER_BOUNDS: Readonly<FleetControllerBounds> = {
  minDecisionIntervalMinutes: 5,
  maxPositionShift: 3,
  maxQueueWaitMinutes: 120,
  holdMinFailures: 3,
  holdMinSample: 4,
  holdFailureRatePercent: 50,
  holdMaxMinutes: 60,
  maxRetriesPerTick: 2,
  maxAutoRetriesPerFeature: 1,
};

/** Advisory until a person chooses otherwise. */
export const DEFAULT_FLEET_CONTROLLER_MODE = FleetControllerMode.Advisory;

/** Id of the single policy row. */
export const FLEET_CONTROLLER_POLICY_ID = 'fleet-controller-policy';

export interface BoundRange {
  min: number;
  max: number;
}

/** The range each bound may take; a person cannot set anything outside it. */
export const FLEET_CONTROLLER_BOUND_RANGES: Readonly<
  Record<keyof FleetControllerBounds, BoundRange>
> = {
  minDecisionIntervalMinutes: { min: 1, max: 60 },
  maxPositionShift: { min: 0, max: 10 },
  maxQueueWaitMinutes: { min: 10, max: 1440 },
  holdMinFailures: { min: 1, max: 20 },
  holdMinSample: { min: 1, max: 50 },
  holdFailureRatePercent: { min: 1, max: 100 },
  holdMaxMinutes: { min: 5, max: 240 },
  maxRetriesPerTick: { min: 0, max: 10 },
  maxAutoRetriesPerFeature: { min: 0, max: 3 },
};

export const FLEET_CONTROLLER_BOUND_KEYS = Object.keys(
  FLEET_CONTROLLER_BOUND_RANGES
) as (keyof FleetControllerBounds)[];

/** The stored policy, or Advisory with the default bounds when none was saved. */
export function resolveFleetControllerPolicy(
  stored: FleetControllerPolicy | null,
  now: Date = new Date(0)
): FleetControllerPolicy {
  if (stored) return stored;
  return {
    id: FLEET_CONTROLLER_POLICY_ID,
    mode: DEFAULT_FLEET_CONTROLLER_MODE,
    ...DEFAULT_FLEET_CONTROLLER_BOUNDS,
    createdAt: now,
    updatedAt: now,
  };
}

export interface BoundViolation {
  field: keyof FleetControllerBounds;
  range: BoundRange;
}

/** Every bound that is not a whole number inside its range. */
export function validateFleetControllerBounds(bounds: FleetControllerBounds): BoundViolation[] {
  return FLEET_CONTROLLER_BOUND_KEYS.filter((field) => {
    const value = bounds[field];
    const range = FLEET_CONTROLLER_BOUND_RANGES[field];
    return !Number.isInteger(value) || value < range.min || value > range.max;
  }).map((field) => ({ field, range: FLEET_CONTROLLER_BOUND_RANGES[field] }));
}

/** One agent type or one repository. */
export interface HoldScopeKey {
  scope: FleetHoldScope;
  agentType?: AgentType;
  repositoryPath?: string;
}

/** Failures and finished runs of one scope in the breaker window. */
export interface ScopeFailureStat extends HoldScopeKey {
  failures: number;
  completed: number;
  lastFailureAt?: Date;
}

/** A scope the controller may hold, with the numbers that qualified it. */
export interface HoldCandidate extends HoldScopeKey {
  failures: number;
  completed: number;
}

/** True when two keys name the same scope (repository paths compared normalized). */
export function sameHoldScope(a: HoldScopeKey, b: HoldScopeKey): boolean {
  if (a.scope !== b.scope) return false;
  if (a.scope === FleetHoldScope.AgentType) {
    return a.agentType !== undefined && a.agentType === b.agentType;
  }
  return (
    a.repositoryPath !== undefined &&
    b.repositoryPath !== undefined &&
    normalizeRepositoryPath(a.repositoryPath) === normalizeRepositoryPath(b.repositoryPath)
  );
}

export interface HoldCandidatesInput {
  stats: readonly ScopeFailureStat[];
  activeHolds: readonly HoldScopeKey[];
  /** Holds a person lifted; a lifted scope needs a newer failure to qualify again. */
  lifts: readonly (HoldScopeKey & { liftedAt: Date })[];
  bounds: FleetControllerBounds;
}

/**
 * Scopes failing enough to be held: at least `holdMinFailures` failures, at
 * least `holdMinSample` finished runs and a failure rate of at least
 * `holdFailureRatePercent`. An already-held scope is not offered again, and a
 * scope a person lifted only qualifies again once a failure finished after
 * the lift — the user's override is not undone by the evidence they already saw.
 */
export function holdCandidates(input: HoldCandidatesInput): HoldCandidate[] {
  const { bounds } = input;
  return input.stats
    .filter((stat) => {
      if (stat.failures < bounds.holdMinFailures) return false;
      if (stat.completed < bounds.holdMinSample) return false;
      if ((stat.failures / stat.completed) * 100 < bounds.holdFailureRatePercent) return false;
      if (input.activeHolds.some((hold) => sameHoldScope(hold, stat))) return false;
      const lastLift = input.lifts
        .filter((lift) => sameHoldScope(lift, stat))
        .reduce<
          Date | undefined
        >((latest, lift) => (!latest || lift.liftedAt > latest ? lift.liftedAt : latest), undefined);
      if (lastLift && !(stat.lastFailureAt && stat.lastFailureAt > lastLift)) return false;
      return true;
    })
    .map((stat) => ({
      scope: stat.scope,
      ...(stat.agentType !== undefined && { agentType: stat.agentType }),
      ...(stat.repositoryPath !== undefined && {
        repositoryPath: normalizeRepositoryPath(stat.repositoryPath),
      }),
      failures: stat.failures,
      completed: stat.completed,
    }));
}

/** A crashed run the controller may resume. */
export interface RetryCandidate {
  featureId: string;
  agentRunId: string;
}

export interface RetryCandidatesInput {
  crashes: readonly RetryCandidate[];
  /** A parked fleet is never retried into. */
  paused: boolean;
  /** How often the controller already retried each agent run (Applied retry decisions). */
  priorRetriesByRun: Readonly<Record<string, number>>;
  bounds: FleetControllerBounds;
}

/** Crashed runs still under the per-run retry budget; none while paused or budgeted to zero. */
export function retryCandidates(input: RetryCandidatesInput): RetryCandidate[] {
  if (input.paused || input.bounds.maxRetriesPerTick === 0) return [];
  return input.crashes.filter(
    (crash) =>
      (input.priorRetriesByRun[crash.agentRunId] ?? 0) < input.bounds.maxAutoRetriesPerFeature
  );
}
