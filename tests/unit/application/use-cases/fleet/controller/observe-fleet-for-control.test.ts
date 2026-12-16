import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import {
  AgentType,
  FleetHoldScope,
  FleetTriageCategory,
  FleetTriagePriority,
  type AgentRun,
  type Feature,
  type FleetTriageItem,
} from '@/domain/generated/output.js';
import { ObserveFleetForControlUseCase } from '@/application/use-cases/fleet/controller/observe-fleet-for-control.use-case.js';
import { createMockFleetRepository } from '../../../../../helpers/fleet-repository.mock.js';
import { createMockSettingsRepository } from '../../../../../helpers/settings-repository.mock.js';
import { createMockFeatureRepository } from '../../../../../helpers/feature-repository.mock.js';
import { createMockAgentRunRepository } from '../../../../../helpers/agent-run-repository.fake.js';
import { createMockFeatureCapacityService } from '../../../../../helpers/feature-capacity.mock.js';
import { InMemoryFleetControl } from '../../../../../helpers/fleet-control-repository.fake.js';
import type { ListFleetTriageItemsUseCase } from '@/application/use-cases/fleet/list-fleet-triage-items.use-case.js';
import type { ResolveFeatureValueHintsUseCase } from '@/application/use-cases/fleet/controller/resolve-feature-value-hints.use-case.js';
import type { GetApprovalAuditSummaryUseCase } from '@/application/use-cases/approval-audit/get-approval-audit-summary.use-case.js';

const NOW = new Date('2026-12-16T12:00:00Z');

function feature(id: string, minutesAgo: number, extra: Partial<Feature> = {}): Feature {
  return {
    id,
    name: `Feature ${id}`,
    repositoryPath: '/repo/a',
    agentRunId: `run-${id}`,
    queuedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
    ...extra,
  } as Feature;
}

function crash(featureId: string, runId: string): FleetTriageItem {
  return {
    featureId,
    featureName: `Feature ${featureId}`,
    slug: featureId,
    priority: FleetTriagePriority.p2,
    category: FleetTriageCategory.crash,
    reason: 'boom',
    runId,
    createdAt: NOW,
  };
}

function setup(options: { audit?: number | 'off' } = {}) {
  const queued = [feature('a', 30), feature('b', 10, { name: 'x'.repeat(500) })];
  const features = createMockFeatureRepository({ listQueued: vi.fn(async () => queued) });
  const runs = createMockAgentRunRepository({
    findByIds: vi.fn(async (ids: string[]) =>
      ids.map(
        (id) =>
          ({
            id,
            agentType: id === 'run-b' ? AgentType.CodexCli : AgentType.ClaudeCode,
          }) as AgentRun
      )
    ),
  });
  const fleet = createMockFleetRepository({
    getScopedFailureStats: vi.fn(async () => [
      {
        scope: FleetHoldScope.AgentType,
        agentType: AgentType.CodexCli,
        failures: 3,
        completed: 4,
        lastFailureAt: NOW,
      },
    ]),
  });
  const settings = createMockSettingsRepository({ load: vi.fn(async () => null) });
  const control = new InMemoryFleetControl();
  const capacity = createMockFeatureCapacityService();
  const triage = {
    execute: vi.fn(async () => [crash('c', 'run-c')]),
  } as unknown as ListFleetTriageItemsUseCase;
  const hints = {
    execute: vi.fn(async () => new Map([['a', { opportunityScore: 4 }]])),
  } as unknown as ResolveFeatureValueHintsUseCase;
  const audit = {
    execute: vi.fn(async () =>
      options.audit === 'off' || options.audit === undefined
        ? undefined
        : { disagreementRate: options.audit }
    ),
  } as unknown as GetApprovalAuditSummaryUseCase;
  const useCase = new ObserveFleetForControlUseCase(
    settings,
    fleet,
    control,
    features,
    runs,
    capacity as never,
    triage,
    hints,
    audit
  );
  return { useCase, features, fleet, control, triage, queued, settings };
}

describe('ObserveFleetForControlUseCase', () => {
  it('composes the queue with agent types, value hints, stats, crashes and candidates', async () => {
    const { useCase } = setup();
    const evidence = await useCase.execute(NOW);

    expect(evidence.queue.map((q) => [q.id, q.agentType, q.fifoPosition])).toEqual([
      ['a', AgentType.ClaudeCode, 1],
      ['b', AgentType.CodexCli, 2],
    ]);
    expect(evidence.queue[0].hint).toEqual({ opportunityScore: 4 });
    expect(evidence.queue[0].waitedMinutes).toBe(30);
    expect(evidence.crashes).toEqual([
      { featureId: 'c', featureName: 'Feature c', agentRunId: 'run-c', reason: 'boom' },
    ]);
    expect(evidence.candidates.holds).toHaveLength(1);
    expect(evidence.candidates.retries).toEqual([{ featureId: 'c', agentRunId: 'run-c' }]);
    expect(evidence.candidates.queuedIds).toEqual(['a', 'b']);
  });

  it('caps evidence strings before they can reach a prompt', async () => {
    const { useCase } = setup();
    const evidence = await useCase.execute(NOW);
    expect(evidence.queue[1].name.length).toBeLessThanOrEqual(120);
  });

  it('omits the audit disagreement rate while the audit flag is off', async () => {
    expect(
      (await setup({ audit: 'off' }).useCase.execute(NOW)).auditDisagreementRate
    ).toBeUndefined();
    expect((await setup({ audit: 0.25 }).useCase.execute(NOW)).auditDisagreementRate).toBe(0.25);
  });

  it('gives identical state an identical fingerprint', async () => {
    const { useCase } = setup();
    expect((await useCase.execute(NOW)).fingerprint).toBe((await useCase.execute(NOW)).fingerprint);
  });

  it('changes the fingerprint when the queue, holds, crashes or scope failures change', async () => {
    const base = setup();
    const before = (await base.useCase.execute(NOW)).fingerprint;

    base.queued.pop();
    expect((await base.useCase.execute(NOW)).fingerprint).not.toBe(before);

    const held = setup();
    await held.control.createHold({
      id: 'h1',
      scope: FleetHoldScope.Repository,
      repositoryPath: '/repo/a',
      reason: 'r',
      decisionId: 'd',
      expiresAt: new Date(NOW.getTime() + 60_000),
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect((await held.useCase.execute(NOW)).fingerprint).not.toBe(before);

    const crashed = setup();
    vi.mocked(crashed.triage.execute).mockResolvedValue([]);
    expect((await crashed.useCase.execute(NOW)).fingerprint).not.toBe(before);

    const failing = setup();
    vi.mocked(failing.fleet.getScopedFailureStats).mockResolvedValue([]);
    expect((await failing.useCase.execute(NOW)).fingerprint).not.toBe(before);
  });

  it('never writes', async () => {
    const { useCase, features, settings, control } = setup();
    const spy = vi.spyOn(control, 'createDecision');
    await useCase.execute(NOW);
    expect(features.update).not.toHaveBeenCalled();
    expect(settings.update).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });
});
