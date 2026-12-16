/**
 * One comparison of a learned-harness version with its parent (spec 153),
 * shared by the Learning history (the badge a person sees) and the
 * regression check (the action Shep takes), so the two can never disagree.
 */

import {
  HarnessVersionTrend,
  type HarnessVersionOutcome,
  type LearnedHarnessVersion,
} from '../../../domain/generated/output.js';
import {
  compareToParent,
  summarizeOutcomes,
  type VersionMetricsSummary,
} from '../../../domain/harness-learning/version-metrics.js';
import type { IHarnessRefinementRepository } from '../../ports/output/repositories/harness-refinement-repository.interface.js';

export interface VersionWithParent {
  trend: HarnessVersionTrend;
  /** (child − parent) / parent friction; positive is worse. 0 without a comparison. */
  relativeChange: number;
  /** The version's own outcome metrics. */
  metrics: VersionMetricsSummary;
  /** Runs recorded on the version. */
  runs: number;
  /** Runs recorded on its parent (0 without one). */
  parentRuns: number;
}

/**
 * Compare a version's outcomes with its parent's. `known` holds outcomes the
 * caller already loaded, by version id; anything missing is read from `runs`.
 */
export async function compareVersionWithParent(
  runs: Pick<IHarnessRefinementRepository, 'listOutcomes'>,
  version: Pick<LearnedHarnessVersion, 'id' | 'parentVersionId'>,
  minSample: number,
  known: ReadonlyMap<string, readonly HarnessVersionOutcome[]> = new Map()
): Promise<VersionWithParent> {
  const outcomesOf = async (id: string) => known.get(id) ?? (await runs.listOutcomes(id));
  const mine = await outcomesOf(version.id);
  if (!version.parentVersionId) {
    return {
      trend: HarnessVersionTrend.NoBaseline,
      relativeChange: 0,
      metrics: summarizeOutcomes(mine),
      runs: mine.length,
      parentRuns: 0,
    };
  }
  const parent = await outcomesOf(version.parentVersionId);
  const comparison = compareToParent(mine, parent, minSample);
  return {
    trend: comparison.trend,
    relativeChange: comparison.relativeChange,
    metrics: comparison.child,
    runs: mine.length,
    parentRuns: parent.length,
  };
}
