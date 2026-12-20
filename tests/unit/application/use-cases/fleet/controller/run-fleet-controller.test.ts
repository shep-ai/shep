import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetControllerTickOutcome,
  FleetHoldScope,
  TelemetryEvent,
  type Settings,
} from '@/domain/generated/output.js';
import { RunFleetControllerUseCase } from '@/application/use-cases/fleet/controller/run-fleet-controller.use-case.js';
import { ApplyFleetControlDecisionUseCase } from '@/application/use-cases/fleet/controller/apply-fleet-control-decision.use-case.js';
import type { ObserveFleetForControlUseCase } from '@/application/use-cases/fleet/controller/observe-fleet-for-control.use-case.js';
import type { FleetControlEvidence } from '@/application/use-cases/fleet/controller/fleet-control-evidence.js';
import {
  FLEET_CONTROL_SCHEMA,
  FLEET_CONTROL_TIMEOUT_MS,
} from '@/application/use-cases/fleet/controller/fleet-control-prompt.js';
import { resolveFleetControllerPolicy } from '@/domain/shared/fleet-control-bounds.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import { createMockSettingsRepository } from '../../../../../helpers/settings-repository.mock.js';
import { InMemoryFleetControl } from '../../../../../helpers/fleet-control-repository.fake.js';
import type { IStructuredAgentCaller } from '@/application/ports/output/agents/structured-agent-caller.interface.js';
import type { RetryFailedFleetFeaturesUseCase } from '@/application/use-cases/fleet/retry-failed-fleet-features.use-case.js';
import type { AdmitQueuedFeaturesUseCase } from '@/application/use-cases/features/capacity/admit-queued-features.use-case.js';

const NOW = new Date('2026-12-16T12:00:00Z');

function settingsWith(fleetController: boolean): Settings {
  const settings = createDefaultSettings();
  return { ...settings, featureFlags: { ...settings.featureFlags!, fleetController } };
}

function evidence(
  overrides: Partial<FleetControlEvidence> = {},
  mode = FleetControllerMode.Autonomous
) {
  const policy = { ...resolveFleetControllerPolicy(null), mode };
  const base: FleetControlEvidence = {
    observedAt: NOW,
    policy,
    paused: false,
    running: 1,
    limit: 2,
    queue: ['a', 'b'].map((id, i) => ({
      id,
      name: id,
      repositoryPath: '/r',
      queuedAt: NOW,
      fifoPosition: i + 1,
      waitedMinutes: 1,
      hint: {},
    })),
    activeHolds: [],
    scopeStats: [],
    crashes: [{ featureId: 'f1', featureName: 'F1', agentRunId: 'run-1', reason: 'boom' }],
    candidates: {
      queuedIds: ['a', 'b'],
      holds: [
        {
          scope: FleetHoldScope.AgentType,
          agentType: AgentType.CodexCli,
          failures: 3,
          completed: 4,
        },
      ],
      retries: [{ featureId: 'f1', agentRunId: 'run-1' }],
      bounds: policy,
    },
    fingerprint: 'fp-1',
  };
  return { ...base, ...overrides };
}

function setup(options: { flag?: boolean; mode?: FleetControllerMode; answer?: unknown } = {}) {
  const settings = createMockSettingsRepository({
    load: vi.fn(async () => settingsWith(options.flag ?? true)),
  });
  const control = new InMemoryFleetControl();
  const seen = evidence({}, options.mode ?? FleetControllerMode.Autonomous);
  const observe = {
    execute: vi.fn(async () => seen),
  } as unknown as ObserveFleetForControlUseCase;
  const agent: IStructuredAgentCaller = {
    call: vi.fn(async () =>
      options.answer !== undefined
        ? options.answer
        : {
            rationale: 'codex is failing',
            admissionOrder: ['b', 'a'],
            hold: { scope: 'agent_type', agentType: 'codex-cli', minutes: 20 },
            retryFeatureIds: ['f1'],
          }
    ) as IStructuredAgentCaller['call'],
  };
  const retry = {
    execute: vi.fn(async () => ({
      totalAttempted: 1,
      retriedCount: 1,
      retried: [{ featureId: 'f1', featureName: 'F1' }],
      failedCount: 0,
      failures: [],
    })),
  } as unknown as RetryFailedFleetFeaturesUseCase;
  const apply = new ApplyFleetControlDecisionUseCase(control, retry);
  const telemetry = { record: vi.fn() };
  const admit = {
    execute: vi.fn(async () => ({ admittedFeatureIds: [] })),
  } as unknown as AdmitQueuedFeaturesUseCase;
  const useCase = new RunFleetControllerUseCase(
    settings,
    control,
    observe,
    agent,
    apply,
    telemetry,
    admit
  );
  return { useCase, settings, control, observe, agent, retry, telemetry, seen, admit };
}

describe('RunFleetControllerUseCase', () => {
  it('is Disabled with the flag off and reads nothing but settings', async () => {
    const { useCase, control, observe, agent } = setup({ flag: false });
    expect((await useCase.execute(NOW)).outcome).toBe(FleetControllerTickOutcome.Disabled);
    expect(control.reads).toBe(0);
    expect(observe.execute).not.toHaveBeenCalled();
    expect(agent.call).not.toHaveBeenCalled();
  });

  it('is Skipped while the last decision is younger than the decision interval', async () => {
    const { useCase, control, agent } = setup();
    await control.createDecision({
      id: 'recent',
      kind: FleetControlDecisionKind.NoAction,
      batchId: 'b0',
      status: FleetControlDecisionStatus.Applied,
      mode: FleetControllerMode.Autonomous,
      rationale: 'r',
      evidenceFingerprint: 'fp',
      createdAt: new Date(NOW.getTime() - 60_000),
      updatedAt: NOW,
    });
    expect((await useCase.execute(NOW)).outcome).toBe(FleetControllerTickOutcome.Skipped);
    expect(agent.call).not.toHaveBeenCalled();
  });

  it('records NoAction without a model call when there is nothing to choose', async () => {
    const { useCase, observe, agent, control } = setup();
    vi.mocked(observe.execute).mockResolvedValue(
      evidence({
        queue: [],
        candidates: {
          queuedIds: [],
          holds: [],
          retries: [],
          bounds: resolveFleetControllerPolicy(null),
        },
      })
    );
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.NoAction);
    expect(agent.call).not.toHaveBeenCalled();
    expect([...control.decisions.values()][0].kind).toBe(FleetControlDecisionKind.NoAction);
  });

  it('calls the structured agent with one turn, no tools, MCP off and no hardcoded agent type', async () => {
    const { useCase, agent } = setup();
    await useCase.execute(NOW);
    const [prompt, schema, options] = vi.mocked(agent.call).mock.calls[0];
    expect(prompt).toContain('fleet controller');
    expect(schema).toBe(FLEET_CONTROL_SCHEMA);
    expect(options).toMatchObject({
      maxTurns: 1,
      tools: [],
      allowedTools: [],
      disableMcp: true,
      silent: true,
      timeout: FLEET_CONTROL_TIMEOUT_MS,
    });
    expect(options).not.toHaveProperty('agentType');
  });

  it('records Failed with the error class only when the model call throws', async () => {
    const { useCase, agent, control, retry } = setup();
    vi.mocked(agent.call).mockRejectedValue(new RangeError('secret /path in message'));
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.Failed);
    const [decision] = control.decisions.values();
    expect(decision.status).toBe(FleetControlDecisionStatus.Failed);
    expect(decision.failureReason).toBe('RangeError');
    expect(control.holds.size).toBe(0);
    expect(retry.execute).not.toHaveBeenCalled();
  });

  it('records Rejected with the validator reason and enforces nothing', async () => {
    const { useCase, control } = setup({ answer: { rationale: 'r', admissionOrder: ['zzz'] } });
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.Rejected);
    const [decision] = control.decisions.values();
    expect(decision.status).toBe(FleetControlDecisionStatus.Rejected);
    expect(decision.failureReason).toBe('unknown_queued_feature');
    expect(control.holds.size).toBe(0);
  });

  it('records Stale when the fleet changed between the call and enforcement', async () => {
    const { useCase, observe, control, retry } = setup();
    vi.mocked(observe.execute)
      .mockResolvedValueOnce(evidence())
      .mockResolvedValueOnce(evidence({ fingerprint: 'fp-2' }));
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.Stale);
    expect([...control.decisions.values()][0].status).toBe(FleetControlDecisionStatus.Stale);
    expect(control.holds.size).toBe(0);
    expect(retry.execute).not.toHaveBeenCalled();
  });

  it('records proposals in Advisory mode and enforces nothing', async () => {
    const { useCase, control, retry } = setup({ mode: FleetControllerMode.Advisory });
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.Proposed);
    const kinds = [...control.decisions.values()].map((d) => [d.kind, d.status]);
    expect(kinds).toEqual(
      expect.arrayContaining([
        [FleetControlDecisionKind.AdmissionOrder, FleetControlDecisionStatus.Proposed],
        [FleetControlDecisionKind.Hold, FleetControlDecisionStatus.Proposed],
        [FleetControlDecisionKind.Retry, FleetControlDecisionStatus.Proposed],
      ])
    );
    expect(control.holds.size).toBe(0);
    expect(retry.execute).not.toHaveBeenCalled();
  });

  it('enforces every decision of one batch in Autonomous mode', async () => {
    const { useCase, control, retry } = setup();
    const result = await useCase.execute(NOW);
    expect(result.outcome).toBe(FleetControllerTickOutcome.Applied);
    const decisions = [...control.decisions.values()];
    expect(new Set(decisions.map((d) => d.batchId)).size).toBe(1);
    expect(decisions.every((d) => d.status === FleetControlDecisionStatus.Applied)).toBe(true);
    expect(
      decisions.find((d) => d.kind === FleetControlDecisionKind.Retry)?.retryAgentRunIds
    ).toEqual(['run-1']);
    expect(control.holds.size).toBe(1);
    expect(retry.execute).toHaveBeenCalledWith({ featureIds: ['f1'] });
  });

  it('drains the queue once after enforcing, so a new plan or hold takes effect now', async () => {
    const { useCase, admit } = setup();
    await useCase.execute(NOW);
    expect(admit.execute).toHaveBeenCalledTimes(1);
  });

  it('does not drain after proposals or refusals', async () => {
    const advisory = setup({ mode: FleetControllerMode.Advisory });
    await advisory.useCase.execute(NOW);
    expect(advisory.admit.execute).not.toHaveBeenCalled();
    const rejected = setup({ answer: { rationale: 'r', admissionOrder: ['zzz'] } });
    await rejected.useCase.execute(NOW);
    expect(rejected.admit.execute).not.toHaveBeenCalled();
  });

  it('still reports Applied when the follow-up drain fails', async () => {
    const { useCase, admit } = setup();
    vi.mocked(admit.execute).mockRejectedValue(new Error('spawn failed'));
    expect((await useCase.execute(NOW)).outcome).toBe(FleetControllerTickOutcome.Applied);
  });

  it('records a model answer that changes nothing as NoAction', async () => {
    const { useCase, control } = setup({ answer: { rationale: 'all good' } });
    expect((await useCase.execute(NOW)).outcome).toBe(FleetControllerTickOutcome.NoAction);
    expect([...control.decisions.values()][0].rationale).toBe('all good');
  });

  it('expires plans and holds past their end before deciding', async () => {
    const { useCase, control } = setup({ answer: { rationale: 'x' } });
    const past = new Date(NOW.getTime() - 60 * 60_000);
    await control.createDecision({
      id: 'old-plan',
      kind: FleetControlDecisionKind.AdmissionOrder,
      batchId: 'b0',
      status: FleetControlDecisionStatus.Applied,
      mode: FleetControllerMode.Autonomous,
      rationale: 'r',
      evidenceFingerprint: 'fp',
      expiresAt: new Date(NOW.getTime() - 1000),
      createdAt: past,
      updatedAt: past,
    });
    await useCase.execute(NOW);
    expect(control.decisions.get('old-plan')?.status).toBe(FleetControlDecisionStatus.Expired);
  });

  it('records one content-free telemetry event per decided tick', async () => {
    const { useCase, telemetry } = setup();
    await useCase.execute(NOW);
    expect(telemetry.record).toHaveBeenCalledTimes(1);
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.FleetControllerDecided, {
      kind: FleetControlDecisionKind.AdmissionOrder,
      status: FleetControlDecisionStatus.Applied,
      mode: FleetControllerMode.Autonomous,
      queued: 2,
      holds: 1,
      retries: 1,
    });
  });
});
