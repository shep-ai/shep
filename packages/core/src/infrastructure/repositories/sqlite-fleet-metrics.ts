/**
 * Fleet breaker metric queries (spec 111, 152, 155).
 *
 * The run-history reads the circuit breaker and the fleet controller judge:
 * consecutive failures, the rolling failure rate, the latest failure and the
 * per-scope failure statistics. Split out of SQLiteFleetRepository so the read
 * model and the metrics each stay one concern; the repository delegates here.
 */

import type Database from 'better-sqlite3';
import { normalizeRepositoryPath } from '../../domain/shared/repository-path.js';
import type {
  FleetLatestFailure,
  FleetMetricWindow,
  ScopedFailureStat,
} from '../../application/ports/output/repositories/fleet-repository.interface.js';
import { AgentRunStatus, FleetHoldScope, SdlcLifecycle } from '../../domain/generated/output.js';
import type { AgentType } from '../../domain/generated/output.js';

const MILLIS_PER_MINUTE = 60_000;

/** Rolling window used by the circuit breaker when no override is supplied. */
export const DEFAULT_WINDOW_MINUTES = 15;

/**
 * Statuses the CIRCUIT BREAKER counts as failures.
 *
 * Deliberately narrower than {@link FAILURE_STATUSES}: it excludes
 * `interrupted`. That status is written by `StopAgentRunUseCase` when the user
 * stops an agent, and by crash/liveness reconciliation after a daemon restart.
 * Counting it was harmless while the breaker only reported a badge; now that a
 * trip PARKS THE WHOLE FLEET, a user who stops four agents in a row — or
 * restarts the daemon with four running — would park every repo by doing
 * something deliberate. The breaker exists to catch a fleet that is *failing*,
 * not one a human is steering.
 */
export const BREAKER_FAILURE_STATUSES: AgentRunStatus[] = [AgentRunStatus.failed];

/** Lifecycles that are still part of the active fleet. */
export const EXCLUDED_LIFECYCLES: SdlcLifecycle[] = [SdlcLifecycle.Archived];

/**
 * Correlated predicate restricting `agent_runs` to runs whose feature belongs
 * to the scoped fleet.
 *
 * A run reaches a repository through its feature, and the fleet's definition of
 * "in scope" must match {@link getOverview}: not soft-deleted, not archived.
 * Runs with no feature row belong to no fleet and are therefore excluded when a
 * scope is supplied — but still counted by the unscoped metric.
 */
/**
 * The stored column, compared directly.
 *
 * This used to be `REPLACE(f.repository_path, char(92), '/')` so that Windows
 * and Unix spellings of the same repository compared equal. Paths are now
 * normalised on write (and existing rows back-filled by migration 144), so the
 * compensation is unnecessary — and it was expensive: wrapping an indexed
 * column in a function makes `idx_features_fleet_scope` unusable.
 */
export const SCOPED_REPO_PATH = 'f.repository_path';

export const SCOPED_RUN_PREDICATE = `
    AND EXISTS (
      SELECT 1 FROM features f
      WHERE f.id = agent_runs.feature_id
        AND f.deleted_at IS NULL
        AND f.lifecycle NOT IN (${EXCLUDED_LIFECYCLES.map(() => '?').join(', ')})
        AND ${SCOPED_REPO_PATH} = ?
    )`;

export class FleetMetricsQueries {
  constructor(private readonly db: Database.Database) {}

  /**
   * The lower bound a breaker metric reads from: the start of the rolling
   * window, narrowed by the user's last acknowledgement.
   *
   * Only ever narrows. A `since` older than the window start (or a future one)
   * cannot widen the window or push it into the future, so a clock skew or a
   * stale acknowledgement can never make the breaker blind for longer than the
   * window it advertises.
   */
  private metricSince(windowMinutes: number, window?: FleetMetricWindow): number {
    const windowStart = Date.now() - windowMinutes * MILLIS_PER_MINUTE;
    const acknowledged = window?.since?.getTime();
    if (acknowledged === undefined || Number.isNaN(acknowledged)) return windowStart;
    return Math.max(windowStart, Math.min(acknowledged, Date.now()));
  }

  async getConsecutiveFailures(
    repositoryPath?: string,
    windowMinutes = DEFAULT_WINDOW_MINUTES,
    window?: FleetMetricWindow
  ): Promise<number> {
    const scope = repositoryPath ? normalizeRepositoryPath(repositoryPath) : undefined;
    const since = this.metricSince(windowMinutes, window);
    const rows = this.db
      .prepare(
        `
        SELECT status FROM agent_runs
        WHERE completed_at IS NOT NULL AND completed_at >= ?${scope ? SCOPED_RUN_PREDICATE : ''}
        ORDER BY completed_at DESC
      `
      )
      .all(since, ...(scope ? [...EXCLUDED_LIFECYCLES, scope] : [])) as {
      status: AgentRunStatus;
    }[];

    let consecutive = 0;
    for (const row of rows) {
      if (!BREAKER_FAILURE_STATUSES.includes(row.status)) break;
      consecutive++;
    }
    return consecutive;
  }

  async getLatestFailure(
    windowMinutes = DEFAULT_WINDOW_MINUTES,
    window?: FleetMetricWindow
  ): Promise<FleetLatestFailure | null> {
    const since = this.metricSince(windowMinutes, window);
    const row = this.db
      .prepare(
        `
        SELECT r.id AS agent_run_id, f.id AS feature_id, f.name AS feature_name
        FROM agent_runs r LEFT JOIN features f ON f.id = r.feature_id
        WHERE r.completed_at IS NOT NULL AND r.completed_at >= ?
          AND r.status IN (${BREAKER_FAILURE_STATUSES.map(() => '?').join(', ')})
        ORDER BY r.completed_at DESC
        LIMIT 1
      `
      )
      .get(since, ...BREAKER_FAILURE_STATUSES) as
      | { agent_run_id: string; feature_id: string | null; feature_name: string | null }
      | undefined;

    if (!row) return null;
    return {
      agentRunId: row.agent_run_id,
      ...(row.feature_id ? { featureId: row.feature_id } : {}),
      ...(row.feature_name ? { featureName: row.feature_name } : {}),
    };
  }

  async getRollingFailureRate(
    repositoryPath?: string,
    windowMinutes = DEFAULT_WINDOW_MINUTES,
    window?: FleetMetricWindow
  ): Promise<{ totalCompleted: number; failedCount: number; failureRatePercent: number }> {
    const scope = repositoryPath ? normalizeRepositoryPath(repositoryPath) : undefined;
    const since = this.metricSince(windowMinutes, window);
    const row = this.db
      .prepare(
        `
        SELECT
          COUNT(*) AS total_completed,
          SUM(CASE WHEN status IN (${BREAKER_FAILURE_STATUSES.map(() => '?').join(', ')}) THEN 1 ELSE 0 END) AS failed_count
        FROM agent_runs
        WHERE completed_at IS NOT NULL AND completed_at >= ?${scope ? SCOPED_RUN_PREDICATE : ''}
      `
      )
      .get(
        ...BREAKER_FAILURE_STATUSES,
        since,
        ...(scope ? [...EXCLUDED_LIFECYCLES, scope] : [])
      ) as {
      total_completed: number;
      failed_count: number | null;
    };

    const totalCompleted = row.total_completed ?? 0;
    const failedCount = row.failed_count ?? 0;

    return {
      totalCompleted,
      failedCount,
      failureRatePercent: totalCompleted > 0 ? (failedCount / totalCompleted) * 100 : 0,
    };
  }

  /**
   * Failures and finished runs in the window, grouped by agent type and by
   * repository (spec 155) — the evidence the fleet controller's hold
   * candidates are judged on. Scoped by the breaker acknowledgement exactly
   * like the breaker metrics. Repository groups only count runs of features
   * still in the fleet (not deleted, not archived); agent-type groups count
   * every run, like the unscoped breaker metric.
   */
  async getScopedFailureStats(
    windowMinutes = DEFAULT_WINDOW_MINUTES,
    window?: FleetMetricWindow
  ): Promise<ScopedFailureStat[]> {
    const since = this.metricSince(windowMinutes, window);
    const failed = BREAKER_FAILURE_STATUSES.map(() => '?').join(', ');
    const aggregate = `
          COUNT(*) AS completed,
          SUM(CASE WHEN r.status IN (${failed}) THEN 1 ELSE 0 END) AS failures,
          MAX(CASE WHEN r.status IN (${failed}) THEN r.completed_at END) AS last_failure_at`;
    const byAgent = this.db
      .prepare(
        `SELECT r.agent_type AS scope_key, ${aggregate}
         FROM agent_runs r
         WHERE r.completed_at IS NOT NULL AND r.completed_at >= ?
         GROUP BY r.agent_type`
      )
      .all(...BREAKER_FAILURE_STATUSES, ...BREAKER_FAILURE_STATUSES, since) as ScopedStatRow[];
    const byRepository = this.db
      .prepare(
        `SELECT f.repository_path AS scope_key, ${aggregate}
         FROM agent_runs r JOIN features f ON f.id = r.feature_id
         WHERE r.completed_at IS NOT NULL AND r.completed_at >= ?
           AND f.deleted_at IS NULL
           AND f.lifecycle NOT IN (${EXCLUDED_LIFECYCLES.map(() => '?').join(', ')})
         GROUP BY f.repository_path`
      )
      .all(
        ...BREAKER_FAILURE_STATUSES,
        ...BREAKER_FAILURE_STATUSES,
        since,
        ...EXCLUDED_LIFECYCLES
      ) as ScopedStatRow[];

    return [
      ...byAgent.map((row) =>
        toStat(row, { scope: FleetHoldScope.AgentType, agentType: row.scope_key as AgentType })
      ),
      ...byRepository.map((row) =>
        toStat(row, {
          scope: FleetHoldScope.Repository,
          repositoryPath: normalizeRepositoryPath(row.scope_key),
        })
      ),
    ];
  }
}

interface ScopedStatRow {
  scope_key: string;
  completed: number;
  failures: number | null;
  last_failure_at: number | null;
}

function toStat(
  row: ScopedStatRow,
  key: Pick<ScopedFailureStat, 'scope' | 'agentType' | 'repositoryPath'>
): ScopedFailureStat {
  return {
    ...key,
    failures: row.failures ?? 0,
    completed: row.completed,
    ...(row.last_failure_at !== null && { lastFailureAt: new Date(row.last_failure_at) }),
  };
}
