import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerAction,
  FleetControllerMode,
  FleetHoldScope,
  type Feature,
  type FleetControlDecision,
  type Settings,
} from '@/domain/generated/output.js';
import { ManageFleetControllerUseCase } from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';
import { ApplyFleetControlDecisionUseCase } from '@/application/use-cases/fleet/controller/apply-fleet-control-decision.use-case.js';
import type { ObserveFleetForControlUseCase } from '@/application/use-cases/fleet/controller/observe-fleet-for-control.use-case.js';
import type { FleetControlEvidence } from '@/application/use-cases/fleet/controller/fleet-control-evidence.js';
import {
  DEFAULT_FLEET_CONTROLLER_BOUNDS,
  FLEET_CONTROLLER_BOUND_RANGES,
  resolveFleetControllerPolicy,
} from '@/domain/shared/fleet-control-bounds.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import { createMockSettingsRepository } from '../../../../../helpers/settings-repository.mock.js';
import { InMemoryFleetControl } from '../../../../../helpers/fleet-control-repository.fake.js';
import type { RetryFailedFleetFeaturesUseCase } from '@/application/use-cases/fleet/retry-failed-fleet-features.use-case.js';
import type { AdmitQueuedFeaturesUseCase } from '@/application/use-cases/features/capacity/admit-queued-features.use-case.js';
import type { ResolveFeatureValueHintsUseCase } from '@/application/use-cases/fleet/controller/resolve-feature-value-hints.use-case.js';
import { createMockFeatureCapacityService } from '../../../../../helpers/feature-capacity.mock.js';
import { createMockFeatureRepository } from '../../../../../helpers/feature-repository.mock.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const LATER = new Date(NOW.getTime() + 60 * 60_000);

function settings(on = true): Settings {
  const s = createDefaultSettings();
  return { ...s, featureFlags: { ...s.featureFlags!, fleetController: on } };
}

function decision(overrides: Partial<FleetControlDecision>): FleetControlDecision {
  return {
    id: 'd',
    kind: FleetControlDecisionKind.AdmissionOrder,
    batchId: 'b',
    status: FleetControlDecisionStatus.Applied,
    mode: FleetControllerMode.Autonomous,
    rationale: 'r',
    evidenceFingerprint: 'fp',
    expiresAt: LATER,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function evidence(queuedIds: string[]): FleetControlEvidence {
  const policy = resolveFleetControllerPolicy(null);
  return {
    observedAt: NOW,
    policy,
    paused: false,
    running: 0,
    limit: 0,
    queue: [],
    activeHolds: [],
    scopeStats: [],
    crashes: [],
    candidates: { queuedIds, holds: [], retries: [], bounds: policy },
    fingerprint: 'fp',
  };
}

function setup(on = true) {
  const control = new InMemoryFleetControl();
  const repo = createMockSettingsRepository({ load: vi.fn(async () => settings(on)) });
  const observe = {
    execute: vi.fn(async () => evidence(['a', 'b'])),
  } as unknown as ObserveFleetForControlUseCase;
  const retry = { execute: vi.fn() } as unknown as RetryFailedFleetFeaturesUseCase;
  const apply = new ApplyFleetControlDecisionUseCase(control, retry);
  const admit = {
    execute: vi.fn(async () => ({ admittedFeatureIds: [] })),
  } as unknown as AdmitQueuedFeaturesUseCase;
  const capacity = createMockFeatureCapacityService({
    snapshot: vi.fn(async () => ({
      limit: 2,
      unlimited: false,
      paused: false,
      running: 1,
      available: 1,
      queue: [
        { featureId: 'b', position: 1, queuedAt: NOW },
        { featureId: 'a', position: 2, queuedAt: NOW, held: true },
      ],
    })),
  });
  const features = createMockFeatureRepository({
    findById: vi.fn(async (id: string) =>
      id === 'b' ? ({ id, name: 'Feature B' } as Feature) : null
    ),
  });
  const hints = {
    execute: vi.fn(async () => new Map([['b', { opportunityScore: 3 }]])),
  } as unknown as ResolveFeatureValueHintsUseCase;
  const useCase = new ManageFleetControllerUseCase(
    repo,
    control,
    observe,
    apply,
    admit,
    capacity as never,
    features,
    hints
  );
  return { control, observe, admit, useCase, repo };
}

describe('ManageFleetControllerUseCase', () => {
  it('reports the default policy, active plan, holds, proposals and recent decisions', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'plan', admissionOrder: ['b', 'a'] }));
    await control.createDecision(
      decision({
        id: 'prop',
        status: FleetControlDecisionStatus.Proposed,
        kind: FleetControlDecisionKind.Retry,
        createdAt: LATER,
      })
    );
    await control.createHold({
      id: 'h',
      scope: FleetHoldScope.AgentType,
      agentType: AgentType.CodexCli,
      reason: 'r',
      decisionId: 'x',
      expiresAt: LATER,
      createdAt: NOW,
      updatedAt: NOW,
    });

    const view = await useCase.get(NOW);

    expect(view.enabled).toBe(true);
    expect(view.policy.mode).toBe(FleetControllerMode.Advisory);
    expect(view.activePlan?.id).toBe('plan');
    expect(view.activeHolds.map((h) => h.id)).toEqual(['h']);
    expect(view.proposals.map((p) => p.id)).toEqual(['prop']);
    // An open proposal is listed once, under proposals, not again as recent.
    expect(view.recentDecisions.map((d) => d.id)).toEqual(['plan']);
  });

  it('lists the queue in admission order with names, value hints and held markers', async () => {
    const { useCase } = setup();
    expect((await useCase.get(NOW)).queue).toEqual([
      {
        featureId: 'b',
        name: 'Feature B',
        position: 1,
        held: false,
        hint: { opportunityScore: 3 },
      },
      { featureId: 'a', name: 'a', position: 2, held: true, hint: {} },
    ]);
  });

  it('offers the shared action list', async () => {
    const { useCase } = setup();
    expect((await useCase.get(NOW)).actions).toEqual([
      { action: FleetControllerAction.SwitchToAutonomous },
    ]);
  });

  it('sets mode and bounds within range and overrides the active plan on a mode switch', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'plan', admissionOrder: ['a'] }));

    const result = await useCase.setPolicy(
      { mode: FleetControllerMode.Autonomous, bounds: { maxPositionShift: 5 } },
      NOW
    );

    expect(result).toMatchObject({ ok: true });
    expect(control.policy).toMatchObject({
      mode: FleetControllerMode.Autonomous,
      maxPositionShift: 5,
    });
    expect(control.decisions.get('plan')).toMatchObject({
      status: FleetControlDecisionStatus.Overridden,
      overriddenAt: NOW,
    });
  });

  it('rejects out-of-range bounds and stores nothing', async () => {
    const { control, useCase } = setup();
    const result = await useCase.setPolicy(
      { bounds: { holdMaxMinutes: FLEET_CONTROLLER_BOUND_RANGES.holdMaxMinutes.max + 1 } },
      NOW
    );
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.message).toMatch(/holdMaxMinutes/);
    expect(control.policy).toBeNull();
  });

  it('applies a proposal that is still valid and admits what it changes', async () => {
    const { control, useCase, admit } = setup();
    await control.createDecision(
      decision({
        id: 'prop',
        status: FleetControlDecisionStatus.Proposed,
        admissionOrder: ['b', 'a'],
      })
    );

    const result = await useCase.applyProposal('prop', NOW);

    expect(result).toMatchObject({ ok: true });
    expect(control.decisions.get('prop')?.status).toBe(FleetControlDecisionStatus.Applied);
    expect(admit.execute).toHaveBeenCalled();
  });

  it('refuses a proposal the world moved past as Stale', async () => {
    const { control, useCase } = setup();
    await control.createDecision(
      decision({
        id: 'prop',
        status: FleetControlDecisionStatus.Proposed,
        admissionOrder: ['gone'],
      })
    );
    const result = await useCase.applyProposal('prop', NOW);
    expect(result).toMatchObject({ ok: false });
    expect(control.decisions.get('prop')?.status).toBe(FleetControlDecisionStatus.Stale);
  });

  it('refuses to apply anything that is not an open proposal', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'done' }));
    expect(await useCase.applyProposal('done', NOW)).toMatchObject({ ok: false });
    expect(await useCase.applyProposal('missing', NOW)).toMatchObject({ ok: false });
  });

  it('lifts a hold, overriding the decision that placed it', async () => {
    const { control, useCase, admit } = setup();
    await control.createDecision(decision({ id: 'hd', kind: FleetControlDecisionKind.Hold }));
    await control.createHold({
      id: 'h',
      scope: FleetHoldScope.Repository,
      repositoryPath: '/r',
      reason: 'r',
      decisionId: 'hd',
      expiresAt: LATER,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(await useCase.liftHold('h', NOW)).toMatchObject({ ok: true });
    expect(control.holds.get('h')?.liftedAt).toEqual(NOW);
    expect(control.decisions.get('hd')).toMatchObject({
      status: FleetControlDecisionStatus.Overridden,
      overriddenAt: NOW,
    });
    expect(admit.execute).toHaveBeenCalled();
    expect(await useCase.liftHold('h', NOW)).toMatchObject({ ok: false });
  });

  it('accepts a unique id prefix for a proposal or a hold, as the CLI prints them', async () => {
    const { control, useCase } = setup();
    await control.createDecision(
      decision({
        id: 'abcd1234-prop',
        status: FleetControlDecisionStatus.Proposed,
        admissionOrder: ['a'],
      })
    );
    await control.createDecision(decision({ id: 'hd', kind: FleetControlDecisionKind.Hold }));
    await control.createHold({
      id: 'ffee9988-hold',
      scope: FleetHoldScope.Repository,
      repositoryPath: '/r',
      reason: 'r',
      decisionId: 'hd',
      expiresAt: LATER,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(await useCase.applyProposal('abcd1234', NOW)).toMatchObject({ ok: true });
    expect(await useCase.liftHold('ffee9988', NOW)).toMatchObject({ ok: true });
  });

  it('lists recent decisions up to a limit', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'one', createdAt: NOW }));
    await control.createDecision(decision({ id: 'two', createdAt: LATER }));
    expect((await useCase.listDecisions(1)).map((d) => d.id)).toEqual(['two']);
  });

  it('performs any offered action through the matching operation', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'plan', admissionOrder: ['a'] }));

    expect(
      await useCase.perform({ action: FleetControllerAction.SwitchToAutonomous }, NOW)
    ).toMatchObject({ ok: true });
    expect(control.policy?.mode).toBe(FleetControllerMode.Autonomous);

    await control.createDecision(decision({ id: 'plan2', admissionOrder: ['a'] }));
    expect(
      await useCase.perform({ action: FleetControllerAction.ClearPlan, targetId: 'plan2' }, NOW)
    ).toMatchObject({ ok: true });
    expect(control.decisions.get('plan2')?.status).toBe(FleetControlDecisionStatus.Overridden);

    expect(
      await useCase.perform({ action: FleetControllerAction.SwitchToAdvisory }, NOW)
    ).toMatchObject({ ok: true });
    expect(control.policy?.mode).toBe(FleetControllerMode.Advisory);
  });

  it('refuses an action that needs a target without one', async () => {
    const { useCase } = setup();
    expect(await useCase.perform({ action: FleetControllerAction.LiftHold }, NOW)).toMatchObject({
      ok: false,
    });
  });

  it('clears the active plan as Overridden', async () => {
    const { control, useCase } = setup();
    await control.createDecision(decision({ id: 'plan', admissionOrder: ['a'] }));
    expect(await useCase.clearPlan(NOW)).toMatchObject({ ok: true });
    expect(control.decisions.get('plan')?.status).toBe(FleetControlDecisionStatus.Overridden);
    expect(await useCase.clearPlan(NOW)).toMatchObject({ ok: false });
  });

  it('refuses every change while the flag is off but still reports the view', async () => {
    const { useCase } = setup(false);
    expect((await useCase.get(NOW)).enabled).toBe(false);
    expect(await useCase.setPolicy({ mode: FleetControllerMode.Autonomous }, NOW)).toMatchObject({
      ok: false,
    });
    expect(await useCase.clearPlan(NOW)).toMatchObject({ ok: false });
  });

  it('keeps every bound when only the mode changes', async () => {
    const { control, useCase } = setup();
    await useCase.setPolicy({ mode: FleetControllerMode.Autonomous }, NOW);
    expect(control.policy).toMatchObject(DEFAULT_FLEET_CONTROLLER_BOUNDS);
  });
});
