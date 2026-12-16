import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetHoldScope,
  type FleetControlDecision,
} from '@/domain/generated/output.js';
import { ApplyFleetControlDecisionUseCase } from '@/application/use-cases/fleet/controller/apply-fleet-control-decision.use-case.js';
import { resolveFleetControllerPolicy } from '@/domain/shared/fleet-control-bounds.js';
import { InMemoryFleetControl } from '../../../../../helpers/fleet-control-repository.fake.js';
import type { RetryFailedFleetFeaturesUseCase } from '@/application/use-cases/fleet/retry-failed-fleet-features.use-case.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const policy = { ...resolveFleetControllerPolicy(null), holdMaxMinutes: 30 };

function decision(overrides: Partial<FleetControlDecision>): FleetControlDecision {
  return {
    id: 'd-new',
    kind: FleetControlDecisionKind.AdmissionOrder,
    batchId: 'b',
    status: FleetControlDecisionStatus.Proposed,
    mode: FleetControllerMode.Autonomous,
    rationale: 'because',
    evidenceFingerprint: 'fp',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function setup() {
  const control = new InMemoryFleetControl();
  const retry = {
    execute: vi.fn(async () => ({
      totalAttempted: 2,
      retriedCount: 1,
      retried: [{ featureId: 'f1', featureName: 'F1' }],
      failedCount: 1,
      failures: [{ featureId: 'f2', featureName: 'F2', reason: 'refused' }],
    })),
  } as unknown as RetryFailedFleetFeaturesUseCase;
  return { control, retry, useCase: new ApplyFleetControlDecisionUseCase(control, retry) };
}

describe('ApplyFleetControlDecisionUseCase', () => {
  it('stores an admission plan as the active plan and supersedes the previous one', async () => {
    const { control, useCase } = setup();
    await control.createDecision(
      decision({
        id: 'd-old',
        status: FleetControlDecisionStatus.Applied,
        admissionOrder: ['x'],
        expiresAt: new Date(NOW.getTime() + 60_000),
      })
    );

    const applied = await useCase.execute({
      decision: decision({ admissionOrder: ['b', 'a'] }),
      policy,
      now: NOW,
    });

    expect(applied.status).toBe(FleetControlDecisionStatus.Applied);
    expect(applied.appliedAt).toEqual(NOW);
    expect(applied.expiresAt).toEqual(
      new Date(NOW.getTime() + 2 * policy.minDecisionIntervalMinutes * 60_000)
    );
    expect(control.decisions.get('d-new')?.status).toBe(FleetControlDecisionStatus.Applied);
    expect(control.decisions.get('d-old')?.status).toBe(FleetControlDecisionStatus.Expired);
  });

  it('writes a hold capped at holdMaxMinutes and links it to the decision', async () => {
    const { control, useCase } = setup();
    const applied = await useCase.execute({
      decision: decision({
        kind: FleetControlDecisionKind.Hold,
        holdScope: FleetHoldScope.AgentType,
        holdAgentType: AgentType.CodexCli,
        holdMinutes: 90,
      }),
      policy,
      now: NOW,
    });

    const hold = control.holds.get(applied.holdId!);
    expect(hold).toMatchObject({
      scope: FleetHoldScope.AgentType,
      agentType: AgentType.CodexCli,
      decisionId: 'd-new',
      reason: 'because',
      expiresAt: new Date(NOW.getTime() + 30 * 60_000),
    });
    expect(applied.expiresAt).toEqual(hold?.expiresAt);
  });

  it('retries through RetryFailedFleetFeaturesUseCase and stores what happened', async () => {
    const { retry, useCase } = setup();
    const applied = await useCase.execute({
      decision: decision({ kind: FleetControlDecisionKind.Retry, retryFeatureIds: ['f1', 'f2'] }),
      policy,
      now: NOW,
    });

    expect(retry.execute).toHaveBeenCalledWith({ featureIds: ['f1', 'f2'] });
    expect(JSON.parse(applied.retryResult!)).toEqual({
      retried: ['f1'],
      failed: [{ featureId: 'f2', reason: 'refused' }],
    });
    expect(applied.status).toBe(FleetControlDecisionStatus.Applied);
  });

  it('records a paused fleet as the retry batch being blocked', async () => {
    const { retry, useCase } = setup();
    vi.mocked(retry.execute).mockResolvedValue({
      totalAttempted: 1,
      retriedCount: 0,
      retried: [],
      failedCount: 0,
      failures: [],
      blockedReason: 'The fleet admission queue is paused',
    });
    const applied = await useCase.execute({
      decision: decision({ kind: FleetControlDecisionKind.Retry, retryFeatureIds: ['f1'] }),
      policy,
      now: NOW,
    });
    expect(JSON.parse(applied.retryResult!).blockedReason).toMatch(/paused/);
  });

  it('records Failed with the error class when enforcement throws', async () => {
    const { retry, useCase } = setup();
    vi.mocked(retry.execute).mockRejectedValue(new TypeError('nope'));
    const applied = await useCase.execute({
      decision: decision({ kind: FleetControlDecisionKind.Retry, retryFeatureIds: ['f1'] }),
      policy,
      now: NOW,
    });
    expect(applied.status).toBe(FleetControlDecisionStatus.Failed);
    expect(applied.failureReason).toBe('TypeError');
  });

  it('updates a decision that is already stored instead of inserting it again', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'd-prop' }));
    const create = vi.spyOn(control, 'createDecision');
    await useCase.execute({
      decision: decision({ id: 'd-prop', admissionOrder: ['a'] }),
      policy,
      now: NOW,
      persisted: true,
    });
    expect(create).not.toHaveBeenCalled();
    expect(control.decisions.get('d-prop')?.status).toBe(FleetControlDecisionStatus.Applied);
  });
});
