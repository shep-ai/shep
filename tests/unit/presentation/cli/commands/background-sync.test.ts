/**
 * startBackgroundSync: the daemon (`_serve`) and `shep ui` keep the same
 * background sync running — retention, tracker sync, knowledge sync
 * (spec 125), PR status, PR comments (spec 124) and outcomes (spec 130) —
 * and stop all of it on shutdown.
 */

import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { tasks, prSync, resolved } = vi.hoisted(() => ({
  tasks: {
    retention: { start: vi.fn(), stop: vi.fn() },
    trackers: { start: vi.fn(), stop: vi.fn() },
    knowledge: { start: vi.fn(), stop: vi.fn() },
    discovery: { start: vi.fn(), stop: vi.fn() },
    audits: { start: vi.fn(), stop: vi.fn() },
    comments: { start: vi.fn(), stop: vi.fn() },
    outcomes: { start: vi.fn(), stop: vi.fn() },
    autopilot: { start: vi.fn(), stop: vi.fn() },
    telemetry: { start: vi.fn(), stop: vi.fn() },
    breaker: { start: vi.fn(), stop: vi.fn() },
  },
  prSync: { start: vi.fn(), stop: vi.fn() },
  resolved: {
    runDue: vi.fn(async () => ({})),
    run: vi.fn(async () => ({})),
    runAll: vi.fn(async () => []),
    execute: vi.fn(async () => ({})),
    announce: vi.fn(async () => undefined),
  },
}));

const jobs: Record<string, () => Promise<unknown>> = {};
/**
 * Due-work jobs in creation order: tracker rules, knowledge sources,
 * discovery, approval audits (spec 154).
 */
const dueJobs: ((now: Date) => Promise<unknown>)[] = [];

vi.mock('@/infrastructure/di/container.js', () => ({
  container: { resolve: vi.fn(() => resolved) },
}));
vi.mock('@/infrastructure/services/maintenance/retention-scheduler.js', () => ({
  RetentionScheduler: vi.fn(function () {
    return tasks.retention;
  }),
}));
vi.mock('@/infrastructure/services/scheduling/due-work-watcher.js', () => ({
  createDueWorkWatcher: vi.fn((job: (now: Date) => Promise<unknown>) => {
    dueJobs.push(job);
    return [tasks.trackers, tasks.knowledge, tasks.discovery, tasks.audits][dueJobs.length - 1];
  }),
}));
vi.mock('@/infrastructure/services/pr-sync/pr-comment-watcher.js', () => ({
  createPrCommentWatcher: vi.fn((job: () => Promise<unknown>) => {
    jobs.comments = job;
    return tasks.comments;
  }),
}));
/** Hourly jobs in creation order: outcomes (spec 130), autopilot (spec 132). */
const hourlyJobs: (() => Promise<unknown>)[] = [];
vi.mock('@/infrastructure/services/scheduling/hourly-watcher.js', () => ({
  createHourlyWatcher: vi.fn((job: () => Promise<unknown>) => {
    hourlyJobs.push(job);
    return [tasks.outcomes, tasks.autopilot][hourlyJobs.length - 1];
  }),
}));
/** The fleet breaker job (spec 152) and its error reporter. */
const breaker: { job?: () => Promise<unknown>; onError?: (error: unknown) => void } = {};
vi.mock('@/infrastructure/services/scheduling/fleet-breaker-watcher.js', () => ({
  announceTripsRecordedElsewhere:
    (
      evaluate: () => Promise<{ recorded: boolean; openTrip?: unknown }>,
      announce: (trip: unknown) => Promise<unknown>
    ) =>
    async () => {
      const tick = await evaluate();
      if (tick.openTrip && !tick.recorded) await announce(tick.openTrip);
    },
  thenRunIsolated:
    (
      first: () => Promise<unknown>,
      next: () => Promise<unknown>,
      onNextError: (error: unknown) => void
    ) =>
    async () => {
      await first();
      try {
        await next();
      } catch (error) {
        onNextError(error);
      }
    },
  createFleetBreakerWatcher: vi.fn(
    (job: () => Promise<unknown>, onError: (error: unknown) => void) => {
      breaker.job = job;
      breaker.onError = onError;
      return tasks.breaker;
    }
  ),
}));
/** Telemetry flush watcher jobs (spec 133). */
const telemetryJobs: { heartbeat?: () => Promise<unknown>; flush?: () => Promise<unknown> } = {};
vi.mock('@/infrastructure/services/telemetry/telemetry-flush-watcher.js', () => ({
  createTelemetryFlushWatcher: vi.fn(
    (jobs: { heartbeat: () => Promise<unknown>; flush: () => Promise<unknown> }) => {
      Object.assign(telemetryJobs, jobs);
      return tasks.telemetry;
    }
  ),
}));
vi.mock('@/infrastructure/services/telemetry/node-telemetry-runtime.js', () => ({
  setTelemetryProcessKind: vi.fn(),
}));
vi.mock('@/infrastructure/services/pr-sync/pr-sync-watcher.service.js', () => ({
  initializePrSyncWatcher: vi.fn(),
  getPrSyncWatcher: vi.fn(() => prSync),
}));
vi.mock('@/infrastructure/persistence/sqlite/connection.js', () => ({
  getExistingConnection: vi.fn(() => ({})),
}));
const flagState = vi.hoisted(() => ({ off: new Set<string>() }));
vi.mock('../../../../../src/presentation/cli/commands/feature-flag-gate.js', () => ({
  isFeatureFlagOn: (flag: string) => !flagState.off.has(flag),
}));
vi.mock('@/application/use-cases/maintenance/prune-retained-data.use-case.js', () => ({
  PruneRetainedDataUseCase: vi.fn(),
}));

import { startBackgroundSync } from '../../../../../src/presentation/cli/commands/background-sync.js';
import { container } from '@/infrastructure/di/container.js';
import { setTelemetryProcessKind } from '@/infrastructure/services/telemetry/node-telemetry-runtime.js';
import { BreakerEvaluationSource, TelemetryProcessKind } from '@/domain/generated/output.js';

describe('startBackgroundSync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dueJobs.length = 0;
    hourlyJobs.length = 0;
    flagState.off.clear();
  });

  it('skips the passes of software-factory areas whose flag is off (spec 135)', async () => {
    flagState.off = new Set([
      'trackers',
      'knowledge',
      'discovery',
      'outcomes',
      'autopilot',
      'approvalAudit',
    ]);
    startBackgroundSync('test');
    vi.mocked(container.resolve).mockClear();
    const now = new Date('2026-10-04T12:00:00Z');
    for (const job of dueJobs) await job(now);
    for (const job of hourlyJobs) await job();
    expect(container.resolve).not.toHaveBeenCalled();
  });

  it('starts every sync and stops it all', () => {
    const sync = startBackgroundSync('test');
    for (const task of [
      tasks.retention,
      tasks.trackers,
      tasks.knowledge,
      tasks.discovery,
      tasks.audits,
      tasks.comments,
      tasks.outcomes,
      tasks.autopilot,
      tasks.telemetry,
      tasks.breaker,
      prSync,
    ]) {
      expect(task.start).toHaveBeenCalledTimes(1);
    }
    sync.stop();
    for (const task of [
      tasks.retention,
      tasks.trackers,
      tasks.knowledge,
      tasks.discovery,
      tasks.audits,
      tasks.comments,
      tasks.outcomes,
      tasks.autopilot,
      tasks.telemetry,
      tasks.breaker,
      prSync,
    ]) {
      expect(task.stop).toHaveBeenCalledTimes(1);
    }
  });

  it('runs the PR comment pass through its use case', async () => {
    startBackgroundSync('test');
    await jobs.comments();
    expect(container.resolve).toHaveBeenCalledWith('SyncPrCommentsUseCase');
    expect(resolved.runDue).toHaveBeenCalled();
  });

  it('runs outcome tracking (spec 130) and autopilot (spec 132) hourly through their use cases', async () => {
    startBackgroundSync('test');
    const [outcomeJob, autopilotJob] = hourlyJobs;
    await outcomeJob();
    expect(container.resolve).toHaveBeenCalledWith('TrackOutcomesUseCase');
    expect(resolved.run).toHaveBeenCalled();
    await autopilotJob();
    expect(container.resolve).toHaveBeenCalledWith('RunAutopilotUseCase');
    expect(resolved.runAll).toHaveBeenCalled();
  });

  it('runs due tracker rules, knowledge sources and discovery through their use cases', async () => {
    startBackgroundSync('test');
    const now = new Date('2026-10-04T12:00:00Z');
    const [trackerJob, knowledgeJob, discoveryJob] = dueJobs;
    await trackerJob(now);
    expect(container.resolve).toHaveBeenCalledWith('SyncTrackerRulesUseCase');
    await knowledgeJob(now);
    expect(container.resolve).toHaveBeenCalledWith('SyncKnowledgeSourcesUseCase');
    await discoveryJob(now);
    expect(container.resolve).toHaveBeenCalledWith('SyncDiscoveryUseCase');
    expect(resolved.runDue).toHaveBeenCalledWith(now);
  });

  it('runs due approval audits through their use case (spec 154)', async () => {
    startBackgroundSync('test');
    const now = new Date('2026-10-04T12:00:00Z');
    await dueJobs[3](now);
    expect(container.resolve).toHaveBeenCalledWith('RunApprovalAuditUseCase');
    expect(resolved.runDue).toHaveBeenCalledWith(now);
  });

  it('marks the process as the daemon and flushes telemetry after the daily heartbeat (spec 133)', async () => {
    startBackgroundSync('test');
    expect(setTelemetryProcessKind).toHaveBeenCalledWith(TelemetryProcessKind.Daemon);
    await telemetryJobs.heartbeat?.();
    expect(container.resolve).toHaveBeenCalledWith('RecordInstallHeartbeatUseCase');
    await telemetryJobs.flush?.();
    expect(container.resolve).toHaveBeenCalledWith('FlushTelemetryUseCase');
    expect(resolved.execute).toHaveBeenCalledTimes(2);
  });

  it('evaluates the fleet breaker on its own tick, whatever the flags (spec 152)', async () => {
    flagState.off = new Set(['trackers', 'knowledge', 'discovery', 'outcomes', 'autopilot']);
    startBackgroundSync('test');

    await breaker.job?.();

    expect(container.resolve).toHaveBeenCalledWith('EvaluateFleetBreakerUseCase');
    expect(resolved.execute).toHaveBeenCalledWith({ source: BreakerEvaluationSource.Daemon });
  });

  it('announces a trip a worker recorded, through the evaluator (spec 152)', async () => {
    const openTrip = { trippedAt: '2026-12-15T10:00:00.000Z', reason: 'r' };
    resolved.execute.mockResolvedValueOnce({ recorded: false, openTrip });
    startBackgroundSync('test');

    await breaker.job?.();

    expect(resolved.announce).toHaveBeenCalledWith(openTrip);
  });

  it('reports a failing breaker pass to stderr with its label', () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    startBackgroundSync('test');

    breaker.onError?.(new Error('boom'));

    expect(write).toHaveBeenCalledWith('[test] fleet breaker failed: Error: boom\n');
    write.mockRestore();
  });

  it('runs the fleet controller right after the breaker in the same tick (spec 155)', async () => {
    startBackgroundSync('test');
    vi.mocked(container.resolve).mockClear();

    await breaker.job?.();

    const tokens = vi.mocked(container.resolve).mock.calls.map(([token]) => token);
    expect(tokens.indexOf('EvaluateFleetBreakerUseCase')).toBeLessThan(
      tokens.indexOf('RunFleetControllerUseCase')
    );
    expect(tokens).toContain('RunFleetControllerUseCase');
  });

  it('does not touch the controller while its flag is off (spec 155)', async () => {
    flagState.off = new Set(['fleetController']);
    startBackgroundSync('test');
    vi.mocked(container.resolve).mockClear();

    await breaker.job?.();

    expect(container.resolve).not.toHaveBeenCalledWith('RunFleetControllerUseCase');
  });

  it('reports a failing controller with its own label and keeps the tick alive (spec 155)', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    resolved.execute
      .mockResolvedValueOnce({ recorded: false })
      .mockRejectedValueOnce(new Error('model down'));
    startBackgroundSync('test');

    await expect(breaker.job?.()).resolves.toBeUndefined();

    expect(write).toHaveBeenCalledWith('[test] fleet controller failed: Error: model down\n');
    write.mockRestore();
  });
});
