import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ProposeGuardrailTighteningUseCase } from '@/application/use-cases/approval-audit/propose-guardrail-tightening.use-case.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { InMemorySupervisorPolicyRepository } from '@/infrastructure/adapters/in-memory/in-memory-supervisor-policy-repository.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism as M,
  DecisionKind,
  GuardrailGateType as G,
  GuardrailTighteningKind as K,
  GuardrailTighteningPolicy,
  SupervisorAutonomy,
  SupervisorScopeType,
  type ApprovalAudit,
  type GuardrailRule,
  type Settings,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-01T10:00:00Z');
const RULES: GuardrailRule[] = [{ id: 'r1', gate: G.merge, maxDiffLines: 400, autoApprove: true }];

const AUDIT: ApprovalAudit = {
  id: 'audit-1',
  featureId: 'feat-1',
  agentRunId: 'run-1',
  gate: G.merge,
  mechanism: M.GuardrailAutoApprove,
  scopeType: SupervisorScopeType.repo,
  scopeId: '/repo',
  guardrailRuleId: 'r1',
  approvedAt: NOW,
  sampled: true,
  alwaysAudit: true,
  status: ApprovalAuditStatus.Completed,
  verdict: ApprovalAuditVerdict.Disagree,
  severity: ApprovalAuditSeverity.Medium,
  proposalKind: K.LowerMaxDiffLines,
  proposalRuleId: 'r1',
  proposalValue: '100',
  holdsMerge: true,
  resolution: ApprovalAuditResolution.Open,
  createdAt: NOW,
  updatedAt: NOW,
};

function settings(policy: GuardrailTighteningPolicy, collaboration = true): Settings {
  const s = createDefaultSettings();
  return {
    ...s,
    featureFlags: { ...s.featureFlags!, approvalAudit: true, collaboration },
    approvalAudit: {
      sampleRate: 0.2,
      maxAuditsPerDay: 20,
      holdMergeOnDisagreement: true,
      tighteningPolicy: policy,
    },
  };
}

describe('ProposeGuardrailTighteningUseCase', () => {
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let policies: InMemorySupervisorPolicyRepository;
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let ask: { execute: ReturnType<typeof vi.fn> };
  let features: { findById: ReturnType<typeof vi.fn> };
  let applications: { findByPath: ReturnType<typeof vi.fn> };
  let useCase: ProposeGuardrailTighteningUseCase;

  async function seedPolicy(rules: GuardrailRule[] = RULES): Promise<void> {
    await policies.create({
      id: 'pol-1',
      scopeType: SupervisorScopeType.repo,
      scopeId: '/repo',
      enabled: true,
      autonomyLevel: SupervisorAutonomy.advisory,
      guardrailRulesJson: JSON.stringify(rules),
      createdAt: NOW,
      updatedAt: NOW,
    });
  }

  beforeEach(async () => {
    audits = createFakeApprovalAuditRepository([AUDIT]);
    policies = new InMemorySupervisorPolicyRepository();
    await seedPolicy();
    settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue(settings(GuardrailTighteningPolicy.Propose)),
    });
    ask = { execute: vi.fn().mockResolvedValue({ enabled: true, question: { id: 'q-1' } }) };
    features = { findById: vi.fn().mockResolvedValue({ id: 'feat-1', repositoryPath: '/repo' }) };
    applications = { findByPath: vi.fn().mockResolvedValue(null) };
    useCase = new ProposeGuardrailTighteningUseCase(
      audits as never,
      policies,
      settingsRepo as never,
      ask as never,
      features as never,
      applications as never
    );
  });

  async function rulesNow(): Promise<GuardrailRule[]> {
    const p = await policies.findByScope(SupervisorScopeType.repo, '/repo');
    return JSON.parse(p!.guardrailRulesJson!);
  }

  it('files one Apply/Dismiss decision and changes no rule under Propose', async () => {
    await useCase.propose(AUDIT);
    expect(ask.execute).toHaveBeenCalledTimes(1);
    const input = ask.execute.mock.calls[0][0];
    expect(input.decision.kind).toBe(DecisionKind.GuardrailTightening);
    expect(input.decision.questions[0].id).toBe('approval-audit:audit-1');
    expect(input.decision.questions[0].options.map((o: { id: string }) => o.id)).toEqual([
      'apply',
      'dismiss',
    ]);
    expect(await rulesNow()).toEqual(RULES);
  });

  it('applies a High supervisor-rule tightening under ApplyTightening and asks Keep/Revert', async () => {
    settingsRepo.load.mockResolvedValue(settings(GuardrailTighteningPolicy.ApplyTightening));
    const high = { ...AUDIT, severity: ApprovalAuditSeverity.High };
    audits.rows[0] = high;
    const result = await useCase.propose(high);
    expect((await rulesNow())[0].maxDiffLines).toBe(100);
    expect(result.resolution).toBe(ApprovalAuditResolution.Applied);
    expect(JSON.parse(result.previousRulesJson!)).toEqual(RULES);
    expect(
      ask.execute.mock.calls[0][0].decision.questions[0].options.map((o: { id: string }) => o.id)
    ).toEqual(['keep', 'revert']);
  });

  it('only proposes a Medium tightening even under ApplyTightening', async () => {
    settingsRepo.load.mockResolvedValue(settings(GuardrailTighteningPolicy.ApplyTightening));
    await useCase.propose(AUDIT);
    expect(await rulesNow()).toEqual(RULES);
  });

  it('never applies disabling a pre-authorized gate on its own', async () => {
    settingsRepo.load.mockResolvedValue(settings(GuardrailTighteningPolicy.ApplyTightening));
    const audit = {
      ...AUDIT,
      severity: ApprovalAuditSeverity.High,
      mechanism: M.PreAuthorizedGate,
      proposalKind: K.DisablePreAuthorizedGate,
      proposalRuleId: undefined,
      proposalValue: 'merge',
    };
    const result = await useCase.propose(audit);
    expect(result.resolution).toBe(ApprovalAuditResolution.Open);
    expect(
      ask.execute.mock.calls[0][0].decision.questions[0].options.map((o: { id: string }) => o.id)
    ).toEqual(['apply', 'dismiss']);
  });

  it('drops a proposal that would not tighten the current rules', async () => {
    const loosen = { ...AUDIT, proposalValue: '900' };
    const result = await useCase.propose(loosen);
    expect(ask.execute).not.toHaveBeenCalled();
    expect(result.proposalKind).toBeUndefined();
    expect(await rulesNow()).toEqual(RULES);
  });

  it('files nothing with collaboration off; the proposal stays on the audit', async () => {
    settingsRepo.load.mockResolvedValue(settings(GuardrailTighteningPolicy.Propose, false));
    const result = await useCase.propose(AUDIT);
    expect(ask.execute).not.toHaveBeenCalled();
    expect(result.proposalKind).toBe(K.LowerMaxDiffLines);
  });
});
