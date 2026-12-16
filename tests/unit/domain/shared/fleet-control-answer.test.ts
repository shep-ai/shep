import { describe, it, expect } from 'vitest';
import { AgentType, FleetHoldScope } from '@/domain/generated/output.js';
import {
  FleetControlAnswerRejection,
  validateFleetControlAnswer,
  type FleetControlCandidates,
} from '@/domain/shared/fleet-control-answer.js';
import { DEFAULT_FLEET_CONTROLLER_BOUNDS } from '@/domain/shared/fleet-control-bounds.js';

const candidates: FleetControlCandidates = {
  queuedIds: ['a', 'b', 'c'],
  holds: [
    { scope: FleetHoldScope.AgentType, agentType: AgentType.CodexCli, failures: 3, completed: 4 },
    { scope: FleetHoldScope.Repository, repositoryPath: 'C:/repo', failures: 3, completed: 4 },
  ],
  retries: [
    { featureId: 'f1', agentRunId: 'r1' },
    { featureId: 'f2', agentRunId: 'r2' },
  ],
  bounds: { ...DEFAULT_FLEET_CONTROLLER_BOUNDS, maxRetriesPerTick: 1, holdMaxMinutes: 60 },
};

function check(answer: unknown) {
  return validateFleetControlAnswer(answer, candidates);
}

describe('validateFleetControlAnswer', () => {
  it('accepts a full answer within the candidate set', () => {
    const result = check({
      rationale: '  codex keeps failing  ',
      admissionOrder: ['c', 'a'],
      hold: { scope: 'repository', repositoryPath: 'C:\\repo', minutes: 30 },
      retryFeatureIds: ['f2'],
    });
    expect(result).toEqual({
      ok: true,
      answer: {
        rationale: 'codex keeps failing',
        admissionOrder: ['c', 'a'],
        hold: { scope: FleetHoldScope.Repository, repositoryPath: 'C:/repo', minutes: 30 },
        retries: [{ featureId: 'f2', agentRunId: 'r2' }],
      },
    });
  });

  it('accepts an answer that changes nothing', () => {
    expect(check({ rationale: 'all fine' })).toEqual({
      ok: true,
      answer: { rationale: 'all fine', retries: [] },
    });
    expect(check({ rationale: 'all fine', hold: null, admissionOrder: [] })).toEqual({
      ok: true,
      answer: { rationale: 'all fine', retries: [] },
    });
  });

  it.each([
    ['not an object', 'nope', FleetControlAnswerRejection.Malformed],
    ['no rationale', { admissionOrder: [] }, FleetControlAnswerRejection.MissingRationale],
    ['blank rationale', { rationale: '  ' }, FleetControlAnswerRejection.MissingRationale],
    [
      'a non-queued id in the order',
      { rationale: 'r', admissionOrder: ['a', 'zzz'] },
      FleetControlAnswerRejection.UnknownQueuedFeature,
    ],
    [
      'a duplicate in the order',
      { rationale: 'r', admissionOrder: ['a', 'a'] },
      FleetControlAnswerRejection.Duplicate,
    ],
    [
      'an unknown hold scope',
      { rationale: 'r', hold: { scope: 'cluster', minutes: 5 } },
      FleetControlAnswerRejection.UnknownHoldScope,
    ],
    [
      'a hold outside the candidates',
      { rationale: 'r', hold: { scope: 'agent_type', agentType: 'claude-code', minutes: 5 } },
      FleetControlAnswerRejection.HoldNotCandidate,
    ],
    [
      'a hold longer than holdMaxMinutes',
      { rationale: 'r', hold: { scope: 'agent_type', agentType: 'codex-cli', minutes: 61 } },
      FleetControlAnswerRejection.HoldTooLong,
    ],
    [
      'a hold with no duration',
      { rationale: 'r', hold: { scope: 'agent_type', agentType: 'codex-cli', minutes: 0 } },
      FleetControlAnswerRejection.HoldTooLong,
    ],
    [
      'a retry outside the candidates',
      { rationale: 'r', retryFeatureIds: ['f9'] },
      FleetControlAnswerRejection.RetryNotCandidate,
    ],
    [
      'a duplicate retry',
      { rationale: 'r', retryFeatureIds: ['f1', 'f1'] },
      FleetControlAnswerRejection.Duplicate,
    ],
    [
      'more retries than maxRetriesPerTick',
      { rationale: 'r', retryFeatureIds: ['f1', 'f2'] },
      FleetControlAnswerRejection.TooManyRetries,
    ],
    [
      'a non-string id',
      { rationale: 'r', admissionOrder: [1] },
      FleetControlAnswerRejection.Malformed,
    ],
  ])('rejects %s', (_label, answer, reason) => {
    expect(check(answer)).toEqual({ ok: false, reason });
  });

  it('caps a long rationale', () => {
    const result = check({ rationale: 'x'.repeat(5000) });
    expect(result.ok && result.answer.rationale.length).toBeLessThanOrEqual(1000);
  });
});
