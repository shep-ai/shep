import { describe, it, expect } from 'vitest';
import { AgentType, FleetControllerMode, FleetHoldScope } from '@/domain/generated/output.js';
import {
  DEFAULT_FLEET_CONTROLLER_BOUNDS,
  FLEET_CONTROLLER_BOUND_RANGES,
  holdCandidates,
  resolveFleetControllerPolicy,
  retryCandidates,
  validateFleetControllerBounds,
  type ScopeFailureStat,
} from '@/domain/shared/fleet-control-bounds.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const at = (minutesAgo: number) => new Date(NOW.getTime() - minutesAgo * 60_000);
const bounds = DEFAULT_FLEET_CONTROLLER_BOUNDS;

function stat(overrides: Partial<ScopeFailureStat>): ScopeFailureStat {
  return {
    scope: FleetHoldScope.AgentType,
    agentType: AgentType.CodexCli,
    failures: 3,
    completed: 4,
    lastFailureAt: at(2),
    ...overrides,
  };
}

describe('resolveFleetControllerPolicy', () => {
  it('reads a missing policy as Advisory with the default bounds', () => {
    const policy = resolveFleetControllerPolicy(null);
    expect(policy.mode).toBe(FleetControllerMode.Advisory);
    expect(policy.maxPositionShift).toBe(DEFAULT_FLEET_CONTROLLER_BOUNDS.maxPositionShift);
  });

  it('returns a stored policy as it is', () => {
    const stored = {
      ...resolveFleetControllerPolicy(null),
      mode: FleetControllerMode.Autonomous,
      maxPositionShift: 5,
    };
    expect(resolveFleetControllerPolicy(stored)).toEqual(stored);
  });
});

describe('validateFleetControllerBounds', () => {
  it('accepts the defaults', () => {
    expect(validateFleetControllerBounds(DEFAULT_FLEET_CONTROLLER_BOUNDS)).toEqual([]);
  });

  it('names every bound outside its range or not a whole number', () => {
    const errors = validateFleetControllerBounds({
      ...DEFAULT_FLEET_CONTROLLER_BOUNDS,
      holdMaxMinutes: FLEET_CONTROLLER_BOUND_RANGES.holdMaxMinutes.max + 1,
      maxPositionShift: -1,
      minDecisionIntervalMinutes: 2.5,
    });
    expect(errors.map((e) => e.field).sort()).toEqual([
      'holdMaxMinutes',
      'maxPositionShift',
      'minDecisionIntervalMinutes',
    ]);
  });
});

describe('holdCandidates', () => {
  it('offers a scope at the failure, sample and rate thresholds', () => {
    const candidates = holdCandidates({ stats: [stat({})], activeHolds: [], lifts: [], bounds });
    expect(candidates).toEqual([
      { scope: FleetHoldScope.AgentType, agentType: AgentType.CodexCli, failures: 3, completed: 4 },
    ]);
  });

  it('skips a scope just under each threshold', () => {
    const under = [
      stat({ failures: bounds.holdMinFailures - 1 }),
      stat({ completed: bounds.holdMinSample - 1, failures: bounds.holdMinSample - 1 }),
      stat({ failures: 3, completed: 7 }), // 42% < 50%
    ];
    for (const s of under) {
      expect(holdCandidates({ stats: [s], activeHolds: [], lifts: [], bounds })).toEqual([]);
    }
  });

  it('skips a scope that is already held', () => {
    expect(
      holdCandidates({
        stats: [stat({})],
        activeHolds: [{ scope: FleetHoldScope.AgentType, agentType: AgentType.CodexCli }],
        lifts: [],
        bounds,
      })
    ).toEqual([]);
  });

  it('offers a lifted scope again only after a failure that finished after the lift', () => {
    const lifted = [
      { scope: FleetHoldScope.AgentType, agentType: AgentType.CodexCli, liftedAt: at(5) },
    ];
    expect(
      holdCandidates({
        stats: [stat({ lastFailureAt: at(10) })],
        activeHolds: [],
        lifts: lifted,
        bounds,
      })
    ).toEqual([]);
    expect(
      holdCandidates({
        stats: [stat({ lastFailureAt: at(1) })],
        activeHolds: [],
        lifts: lifted,
        bounds,
      })
    ).toHaveLength(1);
  });

  it('matches repository scopes whatever their path separators', () => {
    const repo = stat({
      scope: FleetHoldScope.Repository,
      agentType: undefined,
      repositoryPath: 'C:/repos/app',
    });
    expect(
      holdCandidates({
        stats: [repo],
        activeHolds: [{ scope: FleetHoldScope.Repository, repositoryPath: 'C:\\repos\\app' }],
        lifts: [],
        bounds,
      })
    ).toEqual([]);
  });
});

describe('retryCandidates', () => {
  const crashes = [
    { featureId: 'f1', agentRunId: 'r1' },
    { featureId: 'f2', agentRunId: 'r2' },
  ];

  it('offers every crashed run under the per-run budget', () => {
    expect(
      retryCandidates({ crashes, paused: false, priorRetriesByRun: {}, bounds }).map(
        (c) => c.featureId
      )
    ).toEqual(['f1', 'f2']);
  });

  it('offers nothing while the fleet is paused', () => {
    expect(retryCandidates({ crashes, paused: true, priorRetriesByRun: {}, bounds })).toEqual([]);
  });

  it('drops a run the controller already retried as often as allowed', () => {
    expect(
      retryCandidates({
        crashes,
        paused: false,
        priorRetriesByRun: { r1: bounds.maxAutoRetriesPerFeature },
        bounds,
      }).map((c) => c.featureId)
    ).toEqual(['f2']);
  });

  it('offers nothing when the retry budget is zero', () => {
    expect(
      retryCandidates({
        crashes,
        paused: false,
        priorRetriesByRun: {},
        bounds: { ...bounds, maxRetriesPerTick: 0 },
      })
    ).toEqual([]);
  });
});
