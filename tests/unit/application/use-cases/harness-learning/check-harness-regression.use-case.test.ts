import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { CheckHarnessRegressionUseCase } from '@/application/use-cases/harness-learning/check-harness-regression.use-case.js';
import { RollbackHarnessVersionUseCase } from '@/application/use-cases/harness-learning/rollback-harness-version.use-case.js';
import {
  InMemoryHarnessRefinementRepository,
  InMemoryLearnedHarnessRepository,
  fakeHarnessSettler,
  fakeSettingsRepository,
} from '../../../../helpers/harness-learning.fakes.js';
import { createTelemetryDouble } from '../../../../helpers/telemetry.helper.js';
import {
  DecisionKind,
  HarnessAdoptionPolicy,
  HarnessComponentKind,
  HarnessOrigin,
  HarnessRegressionCheckOutcome,
  LearnedHarnessStatus,
  MemoryScope,
  TelemetryEvent,
  type HarnessComponent,
  type LearnedHarnessVersion,
} from '@/domain/generated/output.js';
import { POLICY_ACTOR } from '@/domain/harness-learning/adoption-policy.js';

const T = new Date('2026-10-01T10:00:00Z');
const TEXT: HarnessComponent = {
  kind: HarnessComponentKind.Guardrails,
  path: 'guardrails.md',
  content: 'Run tests.',
  sha256: 'h',
};

function version(id: string, over: Partial<LearnedHarnessVersion> = {}): LearnedHarnessVersion {
  return {
    id,
    scope: MemoryScope.Project,
    repositoryPath: '/repos/app',
    status: LearnedHarnessStatus.Superseded,
    origin: HarnessOrigin.Reflect,
    components: [TEXT],
    sourceFeatureId: 'feat-1',
    createdAt: T,
    updatedAt: T,
    ...over,
  };
}

interface Options {
  policy?: HarnessAdoptionPolicy;
  selfLearning?: boolean;
  adoptedBy?: string;
  childCi?: number[];
  pending?: boolean;
  keptAt?: Date;
  collaboration?: boolean;
}

async function setup(options: Options = {}) {
  const harnesses = new InMemoryLearnedHarnessRepository();
  const runs = new InMemoryHarnessRefinementRepository();
  await harnesses.createVersion(version('v1'));
  await harnesses.createVersion(
    version('v2', {
      parentVersionId: 'v1',
      ...(options.keptAt ? { regressionKeptAt: options.keptAt, regressionKeptBy: 'user:web' } : {}),
    })
  );
  await harnesses.adopt('v2', options.adoptedBy);
  const child = options.childCi ?? [3, 3];
  for (const [i, ci] of child.entries()) {
    await runs.upsertOutcome(outcome('v2', `c${i}`, ci));
  }
  for (const i of [0, 1]) await runs.upsertOutcome(outcome('v1', `p${i}`, 1));

  const telemetry = createTelemetryDouble();
  const settler = fakeHarnessSettler({ pendingRegression: options.pending ?? false });
  const rollback = new RollbackHarnessVersionUseCase(harnesses, settler as never, telemetry);
  const ask = {
    execute: vi.fn(async (input: { decision: unknown }) =>
      options.collaboration === false
        ? { enabled: false }
        : { enabled: true, question: { id: 'q1', decision: input.decision } }
    ),
  };
  const check = new CheckHarnessRegressionUseCase(
    fakeSettingsRepository({
      selfLearning: options.selfLearning ?? true,
      learning: {
        regressionMinSample: 2,
        adoptionPolicy: options.policy ?? HarnessAdoptionPolicy.Auto,
      },
    }),
    harnesses,
    runs,
    rollback,
    ask as never,
    settler as never,
    { findByPath: vi.fn(async () => null) } as never,
    telemetry
  );
  return { harnesses, check, ask, settler, telemetry };
}

function outcome(versionId: string, featureId: string, ciFixAttempts: number) {
  return {
    id: `${versionId}-${featureId}`,
    versionId,
    featureId,
    ciFixAttempts,
    gateRejections: 0,
    validationRepairs: 0,
    numTurns: 0,
    costUsd: 0,
    merged: true,
    createdAt: T,
    updatedAt: T,
  };
}

const INPUT = { versionId: 'v2', agentRunId: 'run-9' };

function eventsOf(telemetry: ReturnType<typeof createTelemetryDouble>, event: TelemetryEvent) {
  return telemetry.record.mock.calls.filter(([e]) => e === event).map(([, props]) => props);
}

describe('CheckHarnessRegressionUseCase (spec 153)', () => {
  it('does nothing while self-learning is off', async () => {
    const { check, ask } = await setup({ selfLearning: false, adoptedBy: POLICY_ACTOR });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.Disabled);
    expect(ask.execute).not.toHaveBeenCalled();
  });

  it('ignores a version that is not the adopted one', async () => {
    const { check, harnesses } = await setup({ adoptedBy: POLICY_ACTOR });
    await harnesses.adopt('v1');
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.NotAdopted);
  });

  it('settles a pending regression question once the version recovers', async () => {
    const { check, settler } = await setup({ childCi: [1, 1], pending: true });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.NotRegressed);
    expect(settler.settleRegression).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'v2' }),
      'Recovered',
      POLICY_ACTOR
    );
  });

  it('rolls back a version the policy adopted and would still adopt', async () => {
    const { check, harnesses, ask, telemetry } = await setup({ adoptedBy: POLICY_ACTOR });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.RolledBack);
    const v2 = await harnesses.findVersion('v2');
    expect(v2?.status).toBe(LearnedHarnessStatus.RolledBack);
    expect(v2?.statusReason).toBe('regressed: friction +200% vs parent over 2/2 runs');
    expect((await harnesses.findVersion('v1'))?.status).toBe(LearnedHarnessStatus.Adopted);
    expect(ask.execute).not.toHaveBeenCalled();
    expect(eventsOf(telemetry, TelemetryEvent.HarnessRegressionDetected)).toEqual([
      { origin: HarnessOrigin.Reflect, autoRolledBack: true },
    ]);
  });

  it('never rolls back a version a person adopted; asks once instead', async () => {
    const { check, harnesses, ask, telemetry } = await setup({ adoptedBy: 'user:web' });
    const result = await check.execute(INPUT);
    expect(result.outcome).toBe(HarnessRegressionCheckOutcome.Asked);
    expect(result.questionId).toBe('q1');
    expect((await harnesses.findVersion('v2'))?.status).toBe(LearnedHarnessStatus.Adopted);
    const asked = ask.execute.mock.calls[0]?.[0] as unknown as {
      decision: { kind: DecisionKind };
      featureId: string;
      agentRunId: string;
    };
    expect(asked.decision.kind).toBe(DecisionKind.HarnessRegression);
    expect(asked.featureId).toBe('feat-1');
    expect(asked.agentRunId).toBe('run-9');
    expect(eventsOf(telemetry, TelemetryEvent.HarnessRegressionDetected)).toEqual([
      { origin: HarnessOrigin.Reflect, autoRolledBack: false },
    ]);
  });

  it('asks rather than rolls back when the policy no longer allows it', async () => {
    const { check } = await setup({
      adoptedBy: POLICY_ACTOR,
      policy: HarnessAdoptionPolicy.Manual,
    });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.Asked);
  });

  it('never files a second question while one is pending', async () => {
    const { check, ask } = await setup({ adoptedBy: 'user:web', pending: true });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.AlreadyAsked);
    expect(ask.execute).not.toHaveBeenCalled();
  });

  it('leaves a kept version alone', async () => {
    const { check, ask } = await setup({ adoptedBy: 'user:web', keptAt: T });
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.Kept);
    expect(ask.execute).not.toHaveBeenCalled();
  });

  it('reports Asked with no question when collaboration is off', async () => {
    const { check } = await setup({ adoptedBy: 'user:web', collaboration: false });
    const result = await check.execute(INPUT);
    expect(result.outcome).toBe(HarnessRegressionCheckOutcome.Asked);
    expect(result.questionId).toBeUndefined();
  });

  it('never throws', async () => {
    const { check, harnesses } = await setup({ adoptedBy: POLICY_ACTOR });
    vi.spyOn(harnesses, 'findVersion').mockRejectedValue(new Error('disk'));
    expect((await check.execute(INPUT)).outcome).toBe(HarnessRegressionCheckOutcome.Failed);
  });
});
