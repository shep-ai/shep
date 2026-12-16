import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  APPROVAL_AUDIT_STALE_MS,
  APPROVAL_AUDIT_TIMEOUT_MS,
  RunApprovalAuditUseCase,
} from '@/application/use-cases/approval-audit/run-approval-audit.use-case.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { createMockAgentRunRepository } from '../../../../helpers/agent-run-repository.fake.js';
import { createTelemetryDouble } from '../../../../helpers/telemetry.helper.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  AgentType,
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditSkipReason,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism as M,
  GuardrailGateType as G,
  GuardrailTighteningKind,
  GuardrailTighteningPolicy,
  SdlcLifecycle,
  SupervisorScopeType,
  TelemetryEvent,
  type ApprovalAudit,
  type Settings,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-01T10:00:00Z');

function settings(on = true, maxAuditsPerDay = 20, holdMergeOnDisagreement = true): Settings {
  const s = createDefaultSettings();
  return {
    ...s,
    featureFlags: { ...s.featureFlags!, approvalAudit: on },
    approvalAudit: {
      sampleRate: 0.2,
      maxAuditsPerDay,
      holdMergeOnDisagreement,
      tighteningPolicy: GuardrailTighteningPolicy.Propose,
    },
  };
}

function pending(id: string, minutesAgo: number, featureId = 'feat-1'): ApprovalAudit {
  const at = new Date(NOW.getTime() - minutesAgo * 60_000);
  return {
    id,
    featureId,
    agentRunId: 'run-1',
    gate: G.merge,
    mechanism: M.GuardrailAutoApprove,
    scopeType: SupervisorScopeType.global,
    approvedAt: at,
    sampled: true,
    alwaysAudit: true,
    status: ApprovalAuditStatus.Pending,
    holdsMerge: false,
    resolution: ApprovalAuditResolution.Open,
    createdAt: at,
    updatedAt: at,
  };
}

const EVIDENCE = {
  request: 'r',
  diff: [],
  diffTruncated: false,
  metrics: { diffLines: 0, filesChanged: 0, modifiedFiles: [], ciPassed: true },
  rules: [],
  approval: { mechanism: M.GuardrailAutoApprove, gate: G.merge, approvedAt: NOW },
  evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
};

const DISAGREE = {
  verdict: 'disagree',
  severity: 'high',
  findings: ['touches auth'],
  proposals: [{ kind: 'require_ci_pass', ruleId: 'r1', value: '', gate: '' }],
};

describe('RunApprovalAuditUseCase', () => {
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let runs: ReturnType<typeof createMockAgentRunRepository>;
  let features: { findById: ReturnType<typeof vi.fn> };
  let caller: { call: ReturnType<typeof vi.fn> };
  let evidence: { execute: ReturnType<typeof vi.fn> };
  let telemetry: ReturnType<typeof createTelemetryDouble>;
  let tightening: { propose: ReturnType<typeof vi.fn> };
  let useCase: RunApprovalAuditUseCase;

  beforeEach(() => {
    audits = createFakeApprovalAuditRepository();
    settingsRepo = createMockSettingsRepository({ load: vi.fn().mockResolvedValue(settings()) });
    runs = createMockAgentRunRepository({
      findById: vi.fn().mockResolvedValue({ agentType: AgentType.ClaudeCode, modelId: 'model-a' }),
    });
    features = {
      findById: vi.fn().mockResolvedValue({ id: 'feat-1', lifecycle: SdlcLifecycle.Review }),
    };
    caller = { call: vi.fn().mockResolvedValue({ ...DISAGREE, proposals: [] }) };
    evidence = { execute: vi.fn().mockResolvedValue(EVIDENCE) };
    telemetry = createTelemetryDouble();
    tightening = { propose: vi.fn().mockResolvedValue(undefined) };
    useCase = new RunApprovalAuditUseCase(
      audits as never,
      settingsRepo as never,
      runs as never,
      features as never,
      caller as never,
      evidence as never,
      telemetry,
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } as never,
      tightening as never
    );
  });

  it('does nothing with the flag off', async () => {
    settingsRepo.load.mockResolvedValue(settings(false));
    audits.rows.push(pending('a', 5));
    expect(await useCase.runDue(NOW)).toEqual({ audited: 0, skipped: 0 });
    expect(caller.call).not.toHaveBeenCalled();
  });

  it('runs due audits oldest first within the budget and skips the rest', async () => {
    settingsRepo.load.mockResolvedValue(settings(true, 2));
    audits.rows.push(pending('late', 1), pending('early', 30), pending('mid', 10));
    expect(await useCase.runDue(NOW)).toEqual({ audited: 2, skipped: 1 });
    const byId = Object.fromEntries(audits.rows.map((a) => [a.id, a]));
    expect(byId.early.status).toBe(ApprovalAuditStatus.Completed);
    expect(byId.mid.status).toBe(ApprovalAuditStatus.Completed);
    expect(byId.late).toMatchObject({
      status: ApprovalAuditStatus.Skipped,
      skipReason: ApprovalAuditSkipReason.BudgetExhausted,
    });
  });

  it('skips an audit with no evidence', async () => {
    evidence.execute.mockResolvedValue(undefined);
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(audits.rows[0]).toMatchObject({
      status: ApprovalAuditStatus.Skipped,
      skipReason: ApprovalAuditSkipReason.EvidenceUnavailable,
    });
    expect(caller.call).not.toHaveBeenCalled();
  });

  it('calls the auditor with no tools, no MCP, no session and a timeout', async () => {
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    const [, , options] = caller.call.mock.calls[0];
    expect(options).toMatchObject({
      allowedTools: [],
      disableMcp: true,
      timeout: APPROVAL_AUDIT_TIMEOUT_MS,
      agentType: AgentType.ClaudeCode,
    });
    expect(options.resumeSession).toBeUndefined();
  });

  it('stores an agreement', async () => {
    caller.call.mockResolvedValue({
      verdict: 'agree',
      severity: 'low',
      findings: ['ok'],
      proposals: [],
    });
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(audits.rows[0]).toMatchObject({
      status: ApprovalAuditStatus.Completed,
      verdict: ApprovalAuditVerdict.Agree,
      findings: ['ok'],
      holdsMerge: false,
      auditorAgentType: AgentType.ClaudeCode,
      evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
    });
    expect(audits.rows[0].independence).toBeDefined();
    expect(audits.rows[0].auditedAt).toBeInstanceOf(Date);
    expect(tightening.propose).not.toHaveBeenCalled();
  });

  it('holds the merge of an unmerged feature on a disagreement and hands on the proposal', async () => {
    caller.call.mockResolvedValue(DISAGREE);
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(audits.rows[0]).toMatchObject({
      verdict: ApprovalAuditVerdict.Disagree,
      severity: ApprovalAuditSeverity.High,
      holdsMerge: true,
      proposalKind: GuardrailTighteningKind.RequireCiPass,
      proposalRuleId: 'r1',
    });
    expect(tightening.propose).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('does not hold a merged feature, nor when holding is turned off', async () => {
    features.findById.mockResolvedValue({ id: 'feat-1', lifecycle: SdlcLifecycle.Maintain });
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(audits.rows[0].holdsMerge).toBe(false);

    features.findById.mockResolvedValue({ id: 'feat-2', lifecycle: SdlcLifecycle.Review });
    settingsRepo.load.mockResolvedValue(settings(true, 20, false));
    audits.rows.push(pending('b', 5, 'feat-2'));
    await useCase.runDue(NOW);
    expect(audits.rows[1].holdsMerge).toBe(false);
  });

  it('is Inconclusive, never Agree, when the caller fails or answers nonsense', async () => {
    caller.call
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce({ verdict: 'yes' });
    audits.rows.push(pending('a', 10), pending('b', 5));
    await useCase.runDue(NOW);
    for (const row of audits.rows) {
      expect(row.status).toBe(ApprovalAuditStatus.Completed);
      expect(row.verdict).toBe(ApprovalAuditVerdict.Inconclusive);
      expect(row.error).toBeDefined();
    }
  });

  it('retries a stale running audit once, then gives up as Inconclusive', async () => {
    const stale = {
      ...pending('s', 120),
      status: ApprovalAuditStatus.Running,
      updatedAt: new Date(NOW.getTime() - APPROVAL_AUDIT_STALE_MS - 1),
    };
    audits.rows.push(stale);
    evidence.execute.mockImplementation(() => new Promise(() => undefined));
    // First pass: back to Pending, then it starts again and hangs (stays Running).
    void useCase.runDue(NOW);
    await vi.waitFor(() => expect(evidence.execute).toHaveBeenCalled());
    const later = new Date(NOW.getTime() + APPROVAL_AUDIT_STALE_MS + 60_000);
    audits.rows[0].updatedAt = new Date(later.getTime() - APPROVAL_AUDIT_STALE_MS - 1);
    evidence.execute.mockResolvedValue(EVIDENCE);
    await useCase.runDue(later);
    expect(audits.rows[0]).toMatchObject({
      status: ApprovalAuditStatus.Completed,
      verdict: ApprovalAuditVerdict.Inconclusive,
    });
  });

  it('records content-free telemetry', async () => {
    caller.call.mockResolvedValue(DISAGREE);
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(telemetry.record).toHaveBeenCalledWith(TelemetryEvent.ApprovalAuditCompleted, {
      mechanism: M.GuardrailAutoApprove,
      gate: G.merge,
      verdict: ApprovalAuditVerdict.Disagree,
      severity: ApprovalAuditSeverity.High,
      independence: expect.any(String),
      duration: expect.any(String),
    });
    const props = JSON.stringify(telemetry.record.mock.calls[0][1]);
    for (const leak of ['feat-1', 'run-1', 'r1', 'touches auth', '"a"']) {
      expect(props).not.toContain(leak);
    }
  });

  it('runs one audit on demand', async () => {
    audits.rows.push({
      ...pending('n', 5),
      status: ApprovalAuditStatus.NotSampled,
      sampled: false,
    });
    const audit = await useCase.auditOne('n', NOW);
    expect(audit?.status).toBe(ApprovalAuditStatus.Completed);
    expect(audit?.sampled).toBe(true);
    expect(await useCase.auditOne('missing', NOW)).toBeUndefined();
  });

  it('reports the independence it achieved', async () => {
    audits.rows.push(pending('a', 5));
    await useCase.runDue(NOW);
    expect(Object.values(AuditorIndependence)).toContain(audits.rows[0].independence);
  });
});
