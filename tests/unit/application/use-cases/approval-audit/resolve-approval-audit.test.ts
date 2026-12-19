import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ResolveApprovalAuditUseCase } from '@/application/use-cases/approval-audit/resolve-approval-audit.use-case.js';
import { ApprovalAuditDecisionSettler } from '@/application/use-cases/approval-audit/approval-audit-decision-settler.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { InMemorySupervisorPolicyRepository } from '@/infrastructure/adapters/in-memory/in-memory-supervisor-policy-repository.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  AgentQuestionStatus,
  ApprovalAuditAction,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism as M,
  GuardrailGateType as G,
  GuardrailTighteningKind as K,
  SupervisorAutonomy,
  SupervisorScopeType,
  type AgentQuestion,
  type ApprovalAudit,
  type GuardrailRule,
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
  approvedAt: NOW,
  sampled: true,
  alwaysAudit: true,
  status: ApprovalAuditStatus.Completed,
  verdict: ApprovalAuditVerdict.Disagree,
  severity: ApprovalAuditSeverity.High,
  proposalKind: K.LowerMaxDiffLines,
  proposalRuleId: 'r1',
  proposalValue: '100',
  holdsMerge: true,
  resolution: ApprovalAuditResolution.Open,
  createdAt: NOW,
  updatedAt: NOW,
};

describe('ResolveApprovalAuditUseCase', () => {
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let policies: InMemorySupervisorPolicyRepository;
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let questions: { listByScope: ReturnType<typeof vi.fn>; settlePending: ReturnType<typeof vi.fn> };
  let useCase: ResolveApprovalAuditUseCase;

  const pendingQuestion = {
    id: 'q-1',
    status: AgentQuestionStatus.pending,
    decision: { questions: [{ id: 'approval-audit:audit-1' }] },
  } as unknown as AgentQuestion;

  beforeEach(async () => {
    audits = createFakeApprovalAuditRepository([AUDIT]);
    policies = new InMemorySupervisorPolicyRepository();
    await policies.create({
      id: 'pol-1',
      scopeType: SupervisorScopeType.repo,
      scopeId: '/repo',
      enabled: true,
      autonomyLevel: SupervisorAutonomy.advisory,
      guardrailRulesJson: JSON.stringify(RULES),
      createdAt: NOW,
      updatedAt: NOW,
    });
    const s = createDefaultSettings();
    settingsRepo = createMockSettingsRepository({ load: vi.fn().mockResolvedValue(s) });
    questions = {
      listByScope: vi.fn().mockResolvedValue([pendingQuestion]),
      settlePending: vi.fn().mockResolvedValue(true),
    };
    const settler = new ApprovalAuditDecisionSettler(
      questions as never,
      { findByPath: vi.fn().mockResolvedValue(null) } as never,
      { findById: vi.fn().mockResolvedValue({ id: 'feat-1', repositoryPath: '/repo' }) } as never
    );
    useCase = new ResolveApprovalAuditUseCase(
      audits as never,
      policies,
      settingsRepo as never,
      settler
    );
  });

  async function rulesNow(): Promise<GuardrailRule[]> {
    const p = await policies.findByScope(SupervisorScopeType.repo, '/repo');
    return JSON.parse(p!.guardrailRulesJson!);
  }

  it.each([
    [ApprovalAuditAction.Acknowledge, ApprovalAuditResolution.Acknowledged],
    [ApprovalAuditAction.Dismiss, ApprovalAuditResolution.Dismissed],
  ])('%s clears the merge hold and closes the inbox question', async (action, resolution) => {
    const result = await useCase.execute({ auditId: 'audit-1', action, actor: 'user:me' });
    expect(result.ok).toBe(true);
    expect(audits.rows[0]).toMatchObject({ resolution, holdsMerge: false });
    expect(questions.settlePending).toHaveBeenCalledTimes(1);
    expect(await rulesNow()).toEqual(RULES);
  });

  it('applies the proposal, then reverts to the exact previous rules', async () => {
    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Apply,
          actor: 'user:me',
        })
      ).ok
    ).toBe(true);
    expect((await rulesNow())[0].maxDiffLines).toBe(100);
    expect(audits.rows[0].resolution).toBe(ApprovalAuditResolution.Applied);

    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Revert,
          actor: 'user:me',
        })
      ).ok
    ).toBe(true);
    expect(await rulesNow()).toEqual(RULES);
    expect(audits.rows[0].resolution).toBe(ApprovalAuditResolution.Reverted);
  });

  it('refuses to resolve twice, to revert what was not applied, and an unknown audit', async () => {
    await useCase.execute({
      auditId: 'audit-1',
      action: ApprovalAuditAction.Dismiss,
      actor: 'user:me',
    });
    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Acknowledge,
          actor: 'user:me',
        })
      ).ok
    ).toBe(false);
    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Revert,
          actor: 'user:me',
        })
      ).ok
    ).toBe(false);
    expect(
      (
        await useCase.execute({
          auditId: 'nope',
          action: ApprovalAuditAction.Dismiss,
          actor: 'user:me',
        })
      ).ok
    ).toBe(false);
  });

  it('refuses to apply a proposal that no longer tightens the current rules', async () => {
    await policies.update({
      ...(await policies.findByScope(SupervisorScopeType.repo, '/repo'))!,
      guardrailRulesJson: JSON.stringify([{ ...RULES[0], maxDiffLines: 50 }]),
    });
    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Apply,
          actor: 'user:me',
        })
      ).ok
    ).toBe(false);
  });

  it('applies disabling a pre-authorized gate to the default gates for new features', async () => {
    audits.rows[0] = {
      ...AUDIT,
      proposalKind: K.DisablePreAuthorizedGate,
      proposalRuleId: undefined,
      proposalValue: 'merge',
    };
    const s = createDefaultSettings();
    settingsRepo.load.mockResolvedValue({
      ...s,
      workflow: {
        ...s.workflow,
        approvalGateDefaults: { ...s.workflow.approvalGateDefaults, allowMerge: true },
      },
    });
    expect(
      (
        await useCase.execute({
          auditId: 'audit-1',
          action: ApprovalAuditAction.Apply,
          actor: 'user:me',
        })
      ).ok
    ).toBe(true);
    const saved = settingsRepo.update.mock.calls[0][0];
    expect(saved.workflow.approvalGateDefaults.allowMerge).toBe(false);
  });

  it('maps inbox answers onto actions', async () => {
    const result = await useCase.answer(
      [{ questionId: 'approval-audit:audit-1', optionIds: ['dismiss'] }],
      'user:me'
    );
    expect(result?.ok).toBe(true);
    expect(audits.rows[0].resolution).toBe(ApprovalAuditResolution.Dismissed);
  });
});
