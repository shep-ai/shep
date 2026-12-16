/** Approval audits (spec 154): migration 180 and every field through the repository. */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createInMemoryDatabase } from '../../../helpers/database.helper.js';
import { runSQLiteMigrations } from '@/infrastructure/persistence/sqlite/migrations.js';
import { up } from '@/infrastructure/persistence/sqlite/migrations/180-create-approval-audits.js';
import { SQLiteApprovalAuditRepository } from '@/infrastructure/repositories/sqlite-approval-audit.repository.js';
import {
  AgentType,
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditSkipReason,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism,
  GuardrailGateType,
  GuardrailTighteningKind,
  SupervisorScopeType,
  type ApprovalAudit,
} from '@/domain/generated/output.js';

const T1 = new Date('2026-12-01T10:00:00Z');
const T2 = new Date('2026-12-01T11:00:00Z');
const T3 = new Date('2026-12-02T09:00:00Z');

const FULL: ApprovalAudit = {
  id: 'audit-1',
  featureId: 'feat-1',
  agentRunId: 'run-1',
  gate: GuardrailGateType.merge,
  mechanism: AutomaticApprovalMechanism.SupervisorAutonomous,
  actorId: 'supervisor:sup-1',
  scopeType: SupervisorScopeType.repo,
  scopeId: 'repo-1',
  guardrailRuleId: 'rule-1',
  supervisorDecisionId: 'dec-1',
  checkpointCommit: 'abc123',
  approvedAt: T1,
  sampled: true,
  alwaysAudit: true,
  status: ApprovalAuditStatus.Completed,
  verdict: ApprovalAuditVerdict.Disagree,
  severity: ApprovalAuditSeverity.High,
  findings: ['touches auth without tests', 'diff larger than the rule allows'],
  proposalKind: GuardrailTighteningKind.LowerMaxDiffLines,
  proposalRuleId: 'rule-1',
  proposalValue: '200',
  previousRulesJson: '[{"id":"rule-1","gate":"merge","autoApprove":true}]',
  auditorAgentType: AgentType.CodexCli,
  auditorModelId: 'model-b',
  independence: AuditorIndependence.DifferentAgent,
  evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
  holdsMerge: true,
  resolution: ApprovalAuditResolution.Open,
  auditedAt: T2,
  error: 'local note',
  createdAt: T1,
  updatedAt: T2,
};

const MINIMAL: ApprovalAudit = {
  id: 'audit-2',
  featureId: 'feat-2',
  agentRunId: 'run-2',
  gate: GuardrailGateType.plan,
  mechanism: AutomaticApprovalMechanism.PreAuthorizedGate,
  scopeType: SupervisorScopeType.global,
  approvedAt: T1,
  sampled: false,
  alwaysAudit: false,
  status: ApprovalAuditStatus.NotSampled,
  holdsMerge: false,
  resolution: ApprovalAuditResolution.Open,
  createdAt: T1,
  updatedAt: T1,
};

function pending(id: string, createdAt: Date, featureId = 'feat-3'): ApprovalAudit {
  return {
    ...MINIMAL,
    id,
    featureId,
    sampled: true,
    status: ApprovalAuditStatus.Pending,
    createdAt,
    updatedAt: createdAt,
  };
}

describe('SQLiteApprovalAuditRepository', () => {
  let db: Database.Database;
  let audits: SQLiteApprovalAuditRepository;

  beforeEach(async () => {
    db = createInMemoryDatabase();
    await runSQLiteMigrations(db);
    audits = new SQLiteApprovalAuditRepository(db);
  });
  afterEach(() => db.close());

  it('is idempotent', async () => {
    await expect(up({ context: db } as never)).resolves.toBeUndefined();
  });

  it('round-trips every field, and keeps optional fields absent', async () => {
    await audits.create(FULL);
    await audits.create(MINIMAL);
    expect(await audits.findById('audit-1')).toEqual(FULL);
    expect(await audits.findById('audit-2')).toEqual(MINIMAL);
    expect(await audits.findById('nope')).toBeNull();
  });

  it('updates every column in place', async () => {
    await audits.create(MINIMAL);
    const updated: ApprovalAudit = {
      ...FULL,
      id: MINIMAL.id,
      skipReason: ApprovalAuditSkipReason.BudgetExhausted,
      resolution: ApprovalAuditResolution.Dismissed,
      holdsMerge: false,
      updatedAt: T3,
    };
    await audits.update(updated);
    expect(await audits.findById(MINIMAL.id)).toEqual(updated);
  });

  it('lists pending audits oldest first, up to a limit', async () => {
    await audits.create(pending('p-late', T3));
    await audits.create(pending('p-early', T1));
    await audits.create(pending('p-mid', T2));
    await audits.create(FULL);
    expect((await audits.listDue()).map((a) => a.id)).toEqual(['p-early', 'p-mid', 'p-late']);
    expect((await audits.listDue(2)).map((a) => a.id)).toEqual(['p-early', 'p-mid']);
  });

  it('lists running audits started before a time', async () => {
    await audits.create({ ...pending('r-old', T1), status: ApprovalAuditStatus.Running });
    await audits.create({ ...pending('r-new', T3), status: ApprovalAuditStatus.Running });
    expect((await audits.listRunningBefore(T2)).map((a) => a.id)).toEqual(['r-old']);
  });

  it('counts audits that ran since a time', async () => {
    await audits.create(FULL); // audited at T2
    await audits.create({ ...FULL, id: 'old', auditedAt: T1 });
    await audits.create({ ...pending('r', T3), status: ApprovalAuditStatus.Running });
    expect(await audits.countAuditedSince(new Date('2026-12-01T10:30:00Z'))).toBe(2);
  });

  it('finds only an open, merge-holding disagreement for a feature', async () => {
    await audits.create({ ...FULL, id: 'resolved', resolution: ApprovalAuditResolution.Dismissed });
    await audits.create({ ...FULL, id: 'no-hold', holdsMerge: false });
    await audits.create({ ...FULL, id: 'agree', verdict: ApprovalAuditVerdict.Agree });
    expect(await audits.findOpenHold('feat-1')).toBeNull();
    await audits.create(FULL);
    expect((await audits.findOpenHold('feat-1'))?.id).toBe('audit-1');
    expect(await audits.findOpenHold('feat-2')).toBeNull();
  });

  it('filters by feature, verdict, resolution, mechanism, scope and time, newest first', async () => {
    await audits.create(FULL);
    await audits.create(MINIMAL);
    await audits.create({ ...MINIMAL, id: 'audit-3', approvedAt: T3, createdAt: T3 });

    // Same approval time: the larger id first, so the order is stable.
    expect((await audits.list()).map((a) => a.id)).toEqual(['audit-3', 'audit-2', 'audit-1']);
    expect((await audits.list({ featureId: 'feat-1' })).map((a) => a.id)).toEqual(['audit-1']);
    expect(
      (await audits.list({ verdict: ApprovalAuditVerdict.Disagree })).map((a) => a.id)
    ).toEqual(['audit-1']);
    expect(
      (await audits.list({ mechanism: AutomaticApprovalMechanism.PreAuthorizedGate })).map(
        (a) => a.id
      )
    ).toEqual(['audit-3', 'audit-2']);
    expect(
      (await audits.list({ resolution: ApprovalAuditResolution.Open, limit: 1 })).map((a) => a.id)
    ).toEqual(['audit-3']);
    expect(
      (await audits.list({ scopeType: SupervisorScopeType.repo, scopeId: 'repo-1' })).map(
        (a) => a.id
      )
    ).toEqual(['audit-1']);
    expect((await audits.list({ since: T2 })).map((a) => a.id)).toEqual(['audit-3']);
    expect((await audits.list({ featureIds: ['feat-2'] })).map((a) => a.id)).toEqual([
      'audit-3',
      'audit-2',
    ]);
    expect(await audits.list({ featureIds: [] })).toEqual([]);
  });
});
