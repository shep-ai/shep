import { describe, it, expect } from 'vitest';
import {
  HarnessOrigin,
  HarnessVersionTrend,
  LearnedHarnessStatus,
  MemoryScope,
  type HarnessVersionOutcome,
  type LearnedHarnessVersion,
} from '@/domain/generated/output.js';
import { compareVersionWithParent } from '@/application/use-cases/harness-learning/version-comparison.js';
import { InMemoryHarnessRefinementRepository } from '../../../../helpers/harness-learning.fakes.js';

const T = new Date('2026-10-01T10:00:00Z');

function version(id: string, parentVersionId?: string): LearnedHarnessVersion {
  return {
    id,
    scope: MemoryScope.Project,
    repositoryPath: '/repo',
    ...(parentVersionId ? { parentVersionId } : {}),
    status: LearnedHarnessStatus.Adopted,
    origin: HarnessOrigin.Reflect,
    components: [],
    createdAt: T,
    updatedAt: T,
  };
}

function outcome(
  versionId: string,
  featureId: string,
  ciFixAttempts: number
): HarnessVersionOutcome {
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

async function runs(child: number[], parent: number[]) {
  const repo = new InMemoryHarnessRefinementRepository();
  for (const [i, ci] of child.entries()) await repo.upsertOutcome(outcome('v2', `c${i}`, ci));
  for (const [i, ci] of parent.entries()) await repo.upsertOutcome(outcome('v1', `p${i}`, ci));
  return repo;
}

describe('compareVersionWithParent (spec 153)', () => {
  it('has no baseline without a parent', async () => {
    const result = await compareVersionWithParent(await runs([1], []), version('v1'), 2);
    expect(result.trend).toBe(HarnessVersionTrend.NoBaseline);
    expect(result.relativeChange).toBe(0);
    expect(result.metrics.count).toBe(0);
  });

  it('needs the minimum sample on both sides', async () => {
    const result = await compareVersionWithParent(await runs([3, 3], [1]), version('v2', 'v1'), 2);
    expect(result.trend).toBe(HarnessVersionTrend.InsufficientData);
    expect(result.runs).toBe(2);
    expect(result.parentRuns).toBe(1);
  });

  it('flags a regression once both sides have the sample', async () => {
    const result = await compareVersionWithParent(
      await runs([3, 3], [1, 1]),
      version('v2', 'v1'),
      2
    );
    expect(result.trend).toBe(HarnessVersionTrend.Regressed);
    expect(result.relativeChange).toBeCloseTo(2);
    expect(result.metrics.count).toBe(2);
  });

  it('uses outcomes already loaded instead of reading them again', async () => {
    const repo = await runs([], []);
    const result = await compareVersionWithParent(
      repo,
      version('v2', 'v1'),
      1,
      new Map([
        ['v2', [outcome('v2', 'a', 2)]],
        ['v1', [outcome('v1', 'b', 1)]],
      ])
    );
    expect(result.trend).toBe(HarnessVersionTrend.Regressed);
  });
});
