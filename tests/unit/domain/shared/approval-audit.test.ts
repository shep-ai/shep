import { describe, it, expect } from 'vitest';
import {
  auditActions,
  auditsLeft,
  chooseAuditor,
  isAlwaysAudit,
  sampleFraction,
  shouldAudit,
  summarizeAudits,
} from '@/domain/shared/approval-audit.js';
import { DEFAULT_APPROVAL_AUDIT_CONFIG } from '@/domain/shared/approval-audit-config.js';
import {
  AgentType,
  ApprovalAuditAction,
  GuardrailTighteningKind,
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism as M,
  GuardrailGateType as G,
  SupervisorScopeType,
  type ApprovalAudit,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-01T10:00:00Z');

function audit(overrides: Partial<ApprovalAudit>): ApprovalAudit {
  return {
    id: 'a',
    featureId: 'f',
    agentRunId: 'r',
    gate: G.plan,
    mechanism: M.GuardrailAutoApprove,
    scopeType: SupervisorScopeType.global,
    approvedAt: NOW,
    sampled: false,
    alwaysAudit: false,
    status: ApprovalAuditStatus.NotSampled,
    holdsMerge: false,
    resolution: ApprovalAuditResolution.Open,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

describe('always-audit categories', () => {
  it.each([
    [M.GuardrailAutoApprove, G.merge, true],
    [M.LowRiskBatch, G.merge, true],
    [M.PreAuthorizedGate, G.merge, true],
    [M.SupervisorAutonomous, G.merge, true],
    [M.SupervisorAutonomous, G.prd, true],
    [M.SupervisorAutonomous, G.plan, true],
    [M.GuardrailAutoApprove, G.prd, false],
    [M.LowRiskBatch, G.plan, false],
    [M.PreAuthorizedGate, G.prd, false],
  ])('%s at %s → %s', (mechanism, gate, expected) => {
    expect(isAlwaysAudit(mechanism, gate)).toBe(expected);
  });
});

describe('shouldAudit', () => {
  it('always audits the always-audit categories whatever the rate', () => {
    expect(shouldAudit({ id: 'x', mechanism: M.PreAuthorizedGate, gate: G.merge }, 0)).toEqual({
      sampled: true,
      alwaysAudit: true,
    });
  });

  it('samples none at rate 0 and all at rate 1', () => {
    for (let i = 0; i < 50; i++) {
      const subject = { id: `s-${i}`, mechanism: M.LowRiskBatch, gate: G.plan };
      expect(shouldAudit(subject, 0)).toEqual({ sampled: false, alwaysAudit: false });
      expect(shouldAudit(subject, 1)).toEqual({ sampled: true, alwaysAudit: false });
    }
  });

  it('gives the same answer for the same id and roughly the rate across ids', () => {
    const subject = { id: 'stable', mechanism: M.GuardrailAutoApprove, gate: G.prd };
    expect(shouldAudit(subject, 0.5)).toEqual(shouldAudit(subject, 0.5));
    const sampled = Array.from({ length: 2000 }, (_, i) =>
      shouldAudit({ id: `id-${i}`, mechanism: M.LowRiskBatch, gate: G.prd }, 0.2)
    ).filter((d) => d.sampled).length;
    expect(sampled).toBeGreaterThan(300);
    expect(sampled).toBeLessThan(500);
  });

  it('maps an id into [0, 1)', () => {
    for (const id of ['', 'a', 'zzzzzzzz', '0f0b76f']) {
      const f = sampleFraction(id);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
  });
});

describe('auditsLeft', () => {
  it('is the budget minus what ran, never negative', () => {
    const config = { ...DEFAULT_APPROVAL_AUDIT_CONFIG, maxAuditsPerDay: 3 };
    expect(auditsLeft(config, 0)).toBe(3);
    expect(auditsLeft(config, 2)).toBe(1);
    expect(auditsLeft(config, 3)).toBe(0);
    expect(auditsLeft(config, 9)).toBe(0);
    expect(auditsLeft({ ...config, maxAuditsPerDay: 0 }, 0)).toBe(0);
  });
});

describe('chooseAuditor', () => {
  const implementer = { agentType: AgentType.ClaudeCode, model: 'opus' };
  const available = [AgentType.ClaudeCode, AgentType.CodexCli];

  it('uses a configured, available, different agent type', () => {
    expect(
      chooseAuditor(
        implementer,
        {
          ...DEFAULT_APPROVAL_AUDIT_CONFIG,
          auditorAgentType: AgentType.CodexCli,
          auditorModel: 'm',
        },
        { availableAgentTypes: available, models: ['opus', 'sonnet'] }
      )
    ).toEqual({
      agentType: AgentType.CodexCli,
      model: 'm',
      independence: AuditorIndependence.DifferentAgent,
    });
  });

  it('falls back to the implementer type when the configured one is not available', () => {
    const choice = chooseAuditor(
      implementer,
      { ...DEFAULT_APPROVAL_AUDIT_CONFIG, auditorAgentType: AgentType.Cursor },
      { availableAgentTypes: available, models: ['opus', 'sonnet'] }
    );
    expect(choice.agentType).toBe(AgentType.ClaudeCode);
    expect(choice.independence).toBe(AuditorIndependence.DifferentModel);
    expect(choice.model).toBe('sonnet');
  });

  it('prefers a configured different model for the same agent type', () => {
    expect(
      chooseAuditor(
        implementer,
        { ...DEFAULT_APPROVAL_AUDIT_CONFIG, auditorModel: 'haiku' },
        { availableAgentTypes: available, models: ['opus', 'sonnet'] }
      )
    ).toEqual({
      agentType: AgentType.ClaudeCode,
      model: 'haiku',
      independence: AuditorIndependence.DifferentModel,
    });
  });

  it('is a fresh context when no different model exists', () => {
    expect(
      chooseAuditor(implementer, DEFAULT_APPROVAL_AUDIT_CONFIG, {
        availableAgentTypes: available,
        models: ['opus'],
      })
    ).toEqual({
      agentType: AgentType.ClaudeCode,
      model: 'opus',
      independence: AuditorIndependence.FreshContext,
    });
  });

  it('treats a configured agent type equal to the implementer as the same type', () => {
    const choice = chooseAuditor(
      implementer,
      { ...DEFAULT_APPROVAL_AUDIT_CONFIG, auditorAgentType: AgentType.ClaudeCode },
      { availableAgentTypes: available, models: [] }
    );
    expect(choice).toEqual({
      agentType: AgentType.ClaudeCode,
      model: 'opus',
      independence: AuditorIndependence.FreshContext,
    });
  });

  it('leaves the model unset when neither side knows one', () => {
    expect(
      chooseAuditor({ agentType: AgentType.ClaudeCode }, DEFAULT_APPROVAL_AUDIT_CONFIG, {
        availableAgentTypes: available,
        models: [],
      })
    ).toEqual({ agentType: AgentType.ClaudeCode, independence: AuditorIndependence.FreshContext });
  });
});

describe('summarizeAudits', () => {
  it('reports an undefined rate when nothing was audited', () => {
    const summary = summarizeAudits([]);
    expect(summary).toMatchObject({
      recorded: 0,
      sampled: 0,
      audited: 0,
      disagreed: 0,
      skipped: 0,
      inconclusive: 0,
      openHolds: 0,
    });
    expect(summary.disagreementRate).toBeUndefined();
    expect(summary.coverage).toBeUndefined();
  });

  it('counts coverage, skips, disagreements, holds and independence', () => {
    const done = (id: string, verdict: ApprovalAuditVerdict, extra: Partial<ApprovalAudit> = {}) =>
      audit({
        id,
        sampled: true,
        status: ApprovalAuditStatus.Completed,
        verdict,
        independence: AuditorIndependence.FreshContext,
        ...extra,
      });
    const summary = summarizeAudits([
      audit({ id: 'n1' }),
      audit({ id: 's1', sampled: true, status: ApprovalAuditStatus.Skipped }),
      audit({ id: 'p1', sampled: true, status: ApprovalAuditStatus.Pending }),
      done('a1', ApprovalAuditVerdict.Agree, { independence: AuditorIndependence.DifferentAgent }),
      done('a2', ApprovalAuditVerdict.Agree),
      done('d1', ApprovalAuditVerdict.Disagree, { holdsMerge: true, featureId: 'f1' }),
      done('d2', ApprovalAuditVerdict.Disagree, {
        holdsMerge: true,
        featureId: 'f1',
        resolution: ApprovalAuditResolution.Open,
      }),
      done('d3', ApprovalAuditVerdict.Disagree, {
        holdsMerge: true,
        featureId: 'f2',
        resolution: ApprovalAuditResolution.Dismissed,
      }),
      done('i1', ApprovalAuditVerdict.Inconclusive),
    ]);
    expect(summary).toEqual({
      recorded: 9,
      sampled: 8,
      audited: 5,
      inconclusive: 1,
      skipped: 1,
      disagreed: 3,
      disagreementRate: 3 / 5,
      coverage: 5 / 8,
      openHolds: 1,
      independence: {
        [AuditorIndependence.DifferentAgent]: 1,
        [AuditorIndependence.DifferentModel]: 0,
        [AuditorIndependence.FreshContext]: 5,
      },
    });
  });
});

describe('auditActions', () => {
  const done = { status: ApprovalAuditStatus.Completed, resolution: ApprovalAuditResolution.Open };
  it('offers acknowledge and dismiss on an open audit, apply only with a proposal', () => {
    expect(auditActions(done)).toEqual([
      ApprovalAuditAction.Acknowledge,
      ApprovalAuditAction.Dismiss,
    ]);
    expect(
      auditActions({ ...done, proposalKind: GuardrailTighteningKind.RequireCiPass })
    ).toContain(ApprovalAuditAction.Apply);
  });
  it('offers keep (acknowledge) and revert on an applied tightening, nothing once settled', () => {
    expect(
      auditActions({
        ...done,
        resolution: ApprovalAuditResolution.Applied,
        previousRulesJson: '[]',
      })
    ).toEqual([ApprovalAuditAction.Acknowledge, ApprovalAuditAction.Revert]);
    expect(auditActions({ ...done, resolution: ApprovalAuditResolution.Dismissed })).toEqual([]);
    expect(auditActions({ ...done, status: ApprovalAuditStatus.Pending })).toEqual([]);
  });
});
