/**
 * Fleet breaker autonomy — end-to-end integration (spec 152).
 *
 * Real SQLite, real repositories, real migrations and the real use cases; only
 * the agent process spawn, notifications and telemetry are doubles. No
 * GetFleetOverviewUseCase call anywhere: the point is that the breaker parks
 * the fleet with nobody looking.
 *
 * Capacity is 1: feature `a` holds the slot and `q` waits. Three unrelated
 * runs fail, then `a`'s run fails — the fourth consecutive failure. The worker
 * path judges the breaker BEFORE it drains, so the slot `a` freed is not handed
 * to `q` while the fleet is tripping.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import type Database from 'better-sqlite3';
import { createInMemoryDatabase } from '../../../helpers/database.helper.js';
import { runSQLiteMigrations } from '@/infrastructure/persistence/sqlite/migrations.js';
import { SQLiteFeatureRepository } from '@/infrastructure/repositories/sqlite-feature.repository.js';
import { SQLiteAgentRunRepository } from '@/infrastructure/repositories/agent-run.repository.js';
import { SQLiteSettingsRepository } from '@/infrastructure/repositories/sqlite-settings.repository.js';
import { SQLiteFleetRepository } from '@/infrastructure/repositories/sqlite-fleet.repository.js';
import { StartFeatureUseCase } from '@/application/use-cases/features/start-feature.use-case.js';
import { SpawnFeatureAgentUseCase } from '@/application/use-cases/features/spawn-feature-agent.use-case.js';
import { FeatureCapacityService } from '@/application/use-cases/features/capacity/feature-capacity.service.js';
import { AdmitQueuedFeaturesUseCase } from '@/application/use-cases/features/capacity/admit-queued-features.use-case.js';
import { EvaluateFleetBreakerUseCase } from '@/application/use-cases/fleet/evaluate-fleet-breaker.use-case.js';
import { SetFleetQueuePauseUseCase } from '@/application/use-cases/fleet/set-fleet-queue-pause.use-case.js';
import { recordRunFailure } from '@/infrastructure/services/agents/feature-agent/worker-run-status.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import type { AgentRun, Feature, NotificationEvent } from '@/domain/generated/output.js';
import {
  AgentRunStatus,
  AgentType,
  BreakerEvaluationSource,
  BuildMode,
  NotificationEventType,
  SdlcLifecycle,
} from '@/domain/generated/output.js';

vi.mock('@/infrastructure/services/settings.service.js', () => ({
  getSettings: vi.fn().mockReturnValue({}),
}));

describe('fleet breaker autonomy (integration)', () => {
  let db: Database.Database;
  let featureRepo: SQLiteFeatureRepository;
  let runRepo: SQLiteAgentRunRepository;
  let settingsRepo: SQLiteSettingsRepository;
  let spawn: Mock<(featureId: string) => number>;
  let notify: Mock<(event: NotificationEvent) => void>;
  let startFeature: StartFeatureUseCase;
  let admitQueued: AdmitQueuedFeaturesUseCase;
  let evaluator: EvaluateFleetBreakerUseCase;
  let queuePause: SetFleetQueuePauseUseCase;

  const repoPath = '/integration-tests/fleet-breaker';

  const makeRun = (id: string, status: AgentRunStatus): AgentRun => ({
    id,
    agentType: AgentType.ClaudeCode,
    agentName: 'feature-agent',
    status,
    prompt: 'Implement the feature',
    threadId: `thread-${id}`,
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  const makeFeature = (id: string, overrides?: Partial<Feature>): Feature => ({
    id,
    name: id,
    slug: id,
    description: '',
    userQuery: 'do the thing',
    repositoryPath: repoPath,
    branch: `feat/${id}`,
    lifecycle: SdlcLifecycle.Pending,
    messages: [],
    relatedArtifacts: [],
    buildMode: BuildMode.Application,
    fast: false,
    push: false,
    openPr: false,
    forkAndPr: false,
    commitSpecs: true,
    ciWatchEnabled: true,
    enableEvidence: false,
    injectSkills: false,
    commitEvidence: false,
    approvalGates: { allowPrd: false, allowPlan: false, allowMerge: false },
    agentRunId: `run-${id}`,
    specPath: `/wt/${id}/specs/001`,
    worktreePath: `/wt/${id}`,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  async function seed(id: string, run: AgentRunStatus, overrides?: Partial<Feature>) {
    await runRepo.create(makeRun(`run-${id}`, run));
    await featureRepo.create(makeFeature(id, overrides));
  }

  /** The worker's failure path, with the real breaker evaluation and drain. */
  async function failRun(featureId: string, minutesAgo: number) {
    await runRepo.updateStatus(`run-${featureId}`, AgentRunStatus.running, {});
    await recordRunFailure(
      {
        runRepository: runRepo,
        featureRepository: featureRepo,
        recordLifecycleEvent: async () => undefined,
        drainCapacityQueue: () => admitQueued.execute(),
        evaluateBreaker: () => evaluator.execute({ source: BreakerEvaluationSource.Worker }),
        log: () => undefined,
      },
      {
        runId: `run-${featureId}`,
        featureId,
        message: 'boom',
        failedAt: new Date(Date.now() - minutesAgo * 60_000),
      }
    );
  }

  const spawnedIds = () => spawn.mock.calls.map((call) => String(call[0]));

  async function setUp(autoPause: boolean | undefined) {
    const settings = createDefaultSettings();
    settings.workflow.maxParallelFeatures = 1;
    if (autoPause !== undefined) settings.workflow.circuitBreakerAutoPauseQueue = autoPause;
    await settingsRepo.initialize(settings);

    // `a` takes the only slot, `q` waits behind it.
    await seed('a', AgentRunStatus.pending);
    await seed('q', AgentRunStatus.pending);
    expect((await startFeature.execute('a')).queued).toBe(false);
    expect((await startFeature.execute('q')).queued).toBe(true);

    // Three unrelated finished features whose runs fail first.
    for (const id of ['f1', 'f2', 'f3']) {
      await seed(id, AgentRunStatus.running, { lifecycle: SdlcLifecycle.Maintain });
    }
  }

  beforeEach(async () => {
    db = createInMemoryDatabase();
    await runSQLiteMigrations(db);
    featureRepo = new SQLiteFeatureRepository(db);
    runRepo = new SQLiteAgentRunRepository(db);
    settingsRepo = new SQLiteSettingsRepository(db);
    spawn = vi.fn<(featureId: string) => number>().mockReturnValue(12345);
    notify = vi.fn<(event: NotificationEvent) => void>();

    const capacity = new FeatureCapacityService(featureRepo, settingsRepo);
    const spawnFeatureAgent = new SpawnFeatureAgentUseCase(
      featureRepo,
      runRepo,
      {
        spawn: (featureId: string) => spawn(featureId),
        isAlive: vi.fn(),
        checkAndMarkCrashed: vi.fn(),
      } as never,
      { getWorktreePath: vi.fn().mockReturnValue('/wt/derived') } as never,
      settingsRepo,
      { execute: vi.fn().mockResolvedValue(undefined) } as never
    );
    startFeature = new StartFeatureUseCase(featureRepo, runRepo, spawnFeatureAgent, capacity);
    admitQueued = new AdmitQueuedFeaturesUseCase(featureRepo, capacity, spawnFeatureAgent);
    evaluator = new EvaluateFleetBreakerUseCase(
      settingsRepo,
      new SQLiteFleetRepository(db),
      { notify },
      { record: vi.fn() },
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    );
    queuePause = new SetFleetQueuePauseUseCase(settingsRepo, admitQueued);
  });

  afterEach(() => db.close());

  it('parks the queue on the fourth failure, before the freed slot is handed on', async () => {
    await setUp(undefined);
    expect(spawnedIds()).toEqual(['a']);

    await failRun('f1', 4);
    await failRun('f2', 3);
    await failRun('f3', 2);
    await failRun('a', 1);

    const settings = await settingsRepo.load();
    expect(settings?.workflow.queuePaused).toBeDefined();
    expect(settings?.workflow.breakerTrip?.reason).toContain('4/4');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0].eventType).toBe(NotificationEventType.FleetBreakerTripped);
    // `a`'s slot was freed, but `q` was NOT admitted into the failing fleet.
    expect(spawnedIds()).toEqual(['a']);

    await queuePause.execute({ paused: false });

    const resumed = await settingsRepo.load();
    expect(resumed?.workflow.queuePaused).toBeUndefined();
    expect(resumed?.workflow.breakerAcknowledgedAt).toBeDefined();
    expect(
      (await evaluator.execute({ source: BreakerEvaluationSource.Daemon })).openTrip
    ).toBeUndefined();
    expect(spawnedIds()).toEqual(['a', 'q']);
  });

  it('records and announces a trip without parking when auto-pause is off', async () => {
    await setUp(false);

    await failRun('f1', 4);
    await failRun('f2', 3);
    await failRun('f3', 2);
    await failRun('a', 1);

    const settings = await settingsRepo.load();
    expect(settings?.workflow.breakerTrip).toBeDefined();
    expect(settings?.workflow.queuePaused).toBeUndefined();
    expect(notify).toHaveBeenCalledTimes(1);
    // Nothing parked: the slot `a` freed goes to `q`.
    expect(spawnedIds()).toEqual(['a', 'q']);
  });
});
