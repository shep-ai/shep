import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetHoldScope,
  type AgentRun,
  type Feature,
  type Settings,
} from '@/domain/generated/output.js';
import {
  FIFO_ADMISSION,
  FleetAdmissionPolicy,
} from '@/application/use-cases/features/capacity/fleet-admission-policy.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import { createMockSettingsRepository } from '../../../../../helpers/settings-repository.mock.js';
import { createMockAgentRunRepository } from '../../../../../helpers/agent-run-repository.fake.js';
import { InMemoryFleetControl } from '../../../../../helpers/fleet-control-repository.fake.js';

const NOW = new Date('2026-12-16T12:00:00Z');
const LATER = new Date(NOW.getTime() + 30 * 60_000);

function settings(on: boolean): Settings {
  const s = createDefaultSettings();
  return { ...s, featureFlags: { ...s.featureFlags!, fleetController: on } };
}

function feature(id: string, minutesAgo: number, extra: Partial<Feature> = {}): Feature {
  return {
    id,
    repositoryPath: '/repo',
    agentRunId: `run-${id}`,
    queuedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    ...extra,
  } as Feature;
}

const QUEUE = [feature('a', 30), feature('b', 20), feature('codex', 10)];

function setup(on = true) {
  const control = new InMemoryFleetControl();
  const runs = createMockAgentRunRepository({
    findByIds: vi.fn(async (ids: string[]) =>
      ids.map(
        (id) =>
          ({
            id,
            agentType: id === 'run-codex' ? AgentType.CodexCli : AgentType.ClaudeCode,
          }) as AgentRun
      )
    ),
  });
  const repo = createMockSettingsRepository({ load: vi.fn(async () => settings(on)) });
  return { control, runs, policy: new FleetAdmissionPolicy(repo, control, runs) };
}

describe('FleetAdmissionPolicy', () => {
  it('returns the queue unchanged and reads nothing else with the flag off', async () => {
    const { control, runs, policy } = setup(false);
    const result = await policy.order(QUEUE, NOW);
    expect(result.order.map((f) => f.id)).toEqual(['a', 'b', 'codex']);
    expect(result.held).toEqual([]);
    expect(control.reads).toBe(0);
    expect(runs.findByIds).not.toHaveBeenCalled();
  });

  it('follows the active plan within the bounds', async () => {
    const { control, policy } = setup();
    await control.createDecision({
      id: 'plan',
      kind: FleetControlDecisionKind.AdmissionOrder,
      batchId: 'b',
      status: FleetControlDecisionStatus.Applied,
      mode: FleetControllerMode.Autonomous,
      rationale: 'r',
      evidenceFingerprint: 'fp',
      admissionOrder: ['b', 'a'],
      expiresAt: LATER,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect((await policy.order(QUEUE, NOW)).order.map((f) => f.id)).toEqual(['b', 'a', 'codex']);
  });

  it('ignores a plan that is no longer Applied or has expired', async () => {
    const { control, policy } = setup();
    await control.createDecision({
      id: 'plan',
      kind: FleetControlDecisionKind.AdmissionOrder,
      batchId: 'b',
      status: FleetControlDecisionStatus.Applied,
      mode: FleetControllerMode.Autonomous,
      rationale: 'r',
      evidenceFingerprint: 'fp',
      admissionOrder: ['b', 'a'],
      expiresAt: NOW,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect((await policy.order(QUEUE, NOW)).order.map((f) => f.id)).toEqual(['a', 'b', 'codex']);
  });

  it('leaves features in a held scope out of the order and reports them held', async () => {
    const { control, policy } = setup();
    await control.createHold({
      id: 'h',
      scope: FleetHoldScope.AgentType,
      agentType: AgentType.CodexCli,
      reason: 'r',
      decisionId: 'd',
      expiresAt: LATER,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const result = await policy.order(QUEUE, NOW);
    expect(result.order.map((f) => f.id)).toEqual(['a', 'b']);
    expect(result.held.map((f) => f.id)).toEqual(['codex']);
  });

  it('falls back to arrival order when the controller records cannot be read', async () => {
    const { control, policy } = setup();
    vi.spyOn(control, 'listActiveHolds').mockRejectedValue(new Error('locked'));
    const result = await policy.order(QUEUE, NOW);
    expect(result.order.map((f) => f.id)).toEqual(['a', 'b', 'codex']);
    expect(result.held).toEqual([]);
  });

  it('FIFO_ADMISSION keeps arrival order', async () => {
    expect((await FIFO_ADMISSION.order(QUEUE)).order).toEqual(QUEUE);
  });
});
