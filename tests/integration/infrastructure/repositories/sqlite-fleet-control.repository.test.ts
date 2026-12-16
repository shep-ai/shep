/** Fleet controller (spec 155): migration 181 and every field through the repository. */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createInMemoryDatabase } from '../../../helpers/database.helper.js';
import { runSQLiteMigrations } from '@/infrastructure/persistence/sqlite/migrations.js';
import { up } from '@/infrastructure/persistence/sqlite/migrations/181-create-fleet-controller.js';
import { SQLiteFleetControlRepository } from '@/infrastructure/repositories/sqlite-fleet-control.repository.js';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetHoldScope,
  type FleetAdmissionHold,
  type FleetControlDecision,
  type FleetControllerPolicy,
} from '@/domain/generated/output.js';

const T1 = new Date('2026-12-01T10:00:00Z');
const T2 = new Date('2026-12-01T11:00:00Z');
const T3 = new Date('2026-12-01T12:00:00Z');

const POLICY: FleetControllerPolicy = {
  id: 'policy',
  mode: FleetControllerMode.Autonomous,
  minDecisionIntervalMinutes: 7,
  maxPositionShift: 2,
  maxQueueWaitMinutes: 90,
  holdMinFailures: 4,
  holdMinSample: 5,
  holdFailureRatePercent: 60,
  holdMaxMinutes: 45,
  maxRetriesPerTick: 3,
  maxAutoRetriesPerFeature: 2,
  createdAt: T1,
  updatedAt: T2,
};

const FULL_DECISION: FleetControlDecision = {
  id: 'dec-1',
  kind: FleetControlDecisionKind.Hold,
  batchId: 'batch-1',
  status: FleetControlDecisionStatus.Applied,
  mode: FleetControllerMode.Autonomous,
  rationale: 'codex keeps failing',
  evidenceFingerprint: 'fp-1',
  admissionOrder: ['f-2', 'f-1'],
  holdId: 'hold-1',
  holdScope: FleetHoldScope.Repository,
  holdAgentType: AgentType.CodexCli,
  holdRepositoryPath: 'C:\\repos\\app',
  holdMinutes: 30,
  retryFeatureIds: ['f-3'],
  retryAgentRunIds: ['run-3'],
  retryResult: '{"restarted":1}',
  failureReason: 'StructuredCallError',
  appliedAt: T2,
  expiresAt: T3,
  overriddenAt: T3,
  createdAt: T1,
  updatedAt: T2,
};

function decision(overrides: Partial<FleetControlDecision>): FleetControlDecision {
  return {
    id: 'dec',
    kind: FleetControlDecisionKind.NoAction,
    batchId: 'batch',
    status: FleetControlDecisionStatus.Applied,
    mode: FleetControllerMode.Advisory,
    rationale: 'nothing to do',
    evidenceFingerprint: 'fp',
    createdAt: T1,
    updatedAt: T1,
    ...overrides,
  };
}

function hold(overrides: Partial<FleetAdmissionHold>): FleetAdmissionHold {
  return {
    id: 'hold',
    scope: FleetHoldScope.AgentType,
    agentType: AgentType.ClaudeCode,
    reason: 'failing',
    decisionId: 'dec',
    expiresAt: T3,
    createdAt: T1,
    updatedAt: T1,
    ...overrides,
  };
}

describe('SQLiteFleetControlRepository', () => {
  let db: Database.Database;
  let repo: SQLiteFleetControlRepository;

  beforeEach(async () => {
    db = createInMemoryDatabase();
    await runSQLiteMigrations(db);
    repo = new SQLiteFleetControlRepository(db);
  });

  afterEach(() => db.close());

  it('migration 181 is idempotent', async () => {
    await expect(up({ context: db } as never)).resolves.toBeUndefined();
    await expect(up({ context: db } as never)).resolves.toBeUndefined();
  });

  it('has no policy until one is saved, then round-trips and replaces it', async () => {
    expect(await repo.getPolicy()).toBeNull();
    await repo.savePolicy(POLICY);
    expect(await repo.getPolicy()).toEqual(POLICY);
    await repo.savePolicy({ ...POLICY, mode: FleetControllerMode.Advisory, updatedAt: T3 });
    expect(await repo.getPolicy()).toEqual({
      ...POLICY,
      mode: FleetControllerMode.Advisory,
      updatedAt: T3,
    });
  });

  it('round-trips every decision field and normalizes the repository path', async () => {
    await repo.createDecision(FULL_DECISION);
    expect(await repo.findDecision('dec-1')).toEqual({
      ...FULL_DECISION,
      holdRepositoryPath: 'C:/repos/app',
    });
  });

  it('keeps optional decision fields absent', async () => {
    const minimal = decision({ id: 'min' });
    await repo.createDecision(minimal);
    expect(await repo.findDecision('min')).toEqual(minimal);
    expect(await repo.findDecision('missing')).toBeNull();
  });

  it('updates a decision', async () => {
    await repo.createDecision(decision({ id: 'd', status: FleetControlDecisionStatus.Proposed }));
    await repo.updateDecision(
      decision({ id: 'd', status: FleetControlDecisionStatus.Overridden, overriddenAt: T2 })
    );
    expect((await repo.findDecision('d'))?.status).toBe(FleetControlDecisionStatus.Overridden);
    expect((await repo.findDecision('d'))?.overriddenAt).toEqual(T2);
  });

  it('lists decisions newest first, filtered by status, kind, since and limit', async () => {
    await repo.createDecision(decision({ id: 'a', createdAt: T1 }));
    await repo.createDecision(
      decision({
        id: 'b',
        createdAt: T2,
        kind: FleetControlDecisionKind.AdmissionOrder,
        status: FleetControlDecisionStatus.Proposed,
      })
    );
    await repo.createDecision(
      decision({ id: 'c', createdAt: T3, kind: FleetControlDecisionKind.Retry })
    );

    expect((await repo.listDecisions()).map((d) => d.id)).toEqual(['c', 'b', 'a']);
    expect(
      (await repo.listDecisions({ statuses: [FleetControlDecisionStatus.Proposed] })).map(
        (d) => d.id
      )
    ).toEqual(['b']);
    expect(
      (
        await repo.listDecisions({
          kinds: [FleetControlDecisionKind.Retry, FleetControlDecisionKind.NoAction],
        })
      ).map((d) => d.id)
    ).toEqual(['c', 'a']);
    expect((await repo.listDecisions({ since: T2 })).map((d) => d.id)).toEqual(['c', 'b']);
    expect((await repo.listDecisions({ limit: 1 })).map((d) => d.id)).toEqual(['c']);
    expect(await repo.listDecisions({ statuses: [] })).toEqual([]);
  });

  it('round-trips a hold and normalizes its repository path', async () => {
    const full = hold({
      id: 'h',
      scope: FleetHoldScope.Repository,
      repositoryPath: 'C:\\repos\\app',
      liftedAt: T2,
    });
    await repo.createHold(full);
    expect(await repo.findHold('h')).toEqual({ ...full, repositoryPath: 'C:/repos/app' });
    expect(await repo.findHold('missing')).toBeNull();
  });

  it('lists only holds neither lifted nor expired as active, oldest first', async () => {
    await repo.createHold(hold({ id: 'expired', expiresAt: T1 }));
    await repo.createHold(hold({ id: 'lifted', liftedAt: T1 }));
    await repo.createHold(hold({ id: 'newer', createdAt: T2, expiresAt: T3 }));
    await repo.createHold(hold({ id: 'older', createdAt: T1, expiresAt: T3 }));

    const active = await repo.listActiveHolds(T2);
    expect(active.map((h) => h.id)).toEqual(['older', 'newer']);
  });

  it('stamps a lift through update and lists lifted holds since a moment', async () => {
    await repo.createHold(hold({ id: 'h1' }));
    await repo.createHold(hold({ id: 'h2' }));
    await repo.updateHold(hold({ id: 'h1', liftedAt: T2, updatedAt: T2 }));
    await repo.updateHold(hold({ id: 'h2', liftedAt: T1, updatedAt: T1 }));

    expect((await repo.findHold('h1'))?.liftedAt).toEqual(T2);
    expect((await repo.listActiveHolds(T1)).map((h) => h.id)).toEqual([]);
    expect((await repo.listLiftedHolds(T1)).map((h) => h.id)).toEqual(['h1', 'h2']);
    expect((await repo.listLiftedHolds(T2)).map((h) => h.id)).toEqual(['h1']);
  });
});
