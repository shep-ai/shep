import { describe, it, expect } from 'vitest';
import {
  APPROVAL_AUDIT_SCHEMA,
  MAX_AUDIT_FINDING_CHARS,
  MAX_AUDIT_FINDINGS,
  checkAuditAnswer,
} from '@/domain/shared/approval-audit-answer.js';
import {
  ApprovalAuditSeverity,
  ApprovalAuditVerdict,
  GuardrailTighteningKind,
} from '@/domain/generated/output.js';

const NO_PROPOSAL = { verdict: 'agree', severity: 'low', findings: ['fine'], proposals: [] };

describe('checkAuditAnswer', () => {
  it('keeps a valid agree answer without severity', () => {
    expect(checkAuditAnswer(NO_PROPOSAL)).toEqual({
      verdict: ApprovalAuditVerdict.Agree,
      findings: ['fine'],
    });
  });

  it('keeps a disagreement with its severity and one valid proposal', () => {
    expect(
      checkAuditAnswer({
        verdict: 'disagree',
        severity: 'high',
        findings: ['touches auth'],
        proposals: [{ kind: 'add_blocked_path', ruleId: 'r1', value: 'auth/**', gate: '' }],
      })
    ).toEqual({
      verdict: ApprovalAuditVerdict.Disagree,
      severity: ApprovalAuditSeverity.High,
      findings: ['touches auth'],
      proposal: { kind: GuardrailTighteningKind.AddBlockedPath, ruleId: 'r1', value: 'auth/**' },
    });
  });

  it('drops an invalid proposal but keeps the verdict', () => {
    const checked = checkAuditAnswer({
      verdict: 'disagree',
      severity: 'medium',
      findings: [],
      proposals: [{ kind: 'loosen_everything', ruleId: 'r', value: '', gate: '' }],
    });
    expect(checked?.verdict).toBe(ApprovalAuditVerdict.Disagree);
    expect(checked?.proposal).toBeUndefined();
  });

  it('drops proposals when there are two, and on anything but a disagreement', () => {
    const two = checkAuditAnswer({
      verdict: 'disagree',
      severity: 'low',
      findings: [],
      proposals: [
        { kind: 'require_ci_pass', ruleId: 'a', value: '', gate: '' },
        { kind: 'require_ci_pass', ruleId: 'b', value: '', gate: '' },
      ],
    });
    expect(two?.proposal).toBeUndefined();
    const agree = checkAuditAnswer({
      ...NO_PROPOSAL,
      proposals: [{ kind: 'require_ci_pass', ruleId: 'a', value: '', gate: '' }],
    });
    expect(agree?.proposal).toBeUndefined();
  });

  it('defaults a disagreement without a valid severity to medium', () => {
    expect(
      checkAuditAnswer({
        verdict: 'disagree',
        severity: 'apocalyptic',
        findings: [],
        proposals: [],
      })?.severity
    ).toBe(ApprovalAuditSeverity.Medium);
  });

  it('caps findings in number and length and drops non-strings', () => {
    const checked = checkAuditAnswer({
      ...NO_PROPOSAL,
      findings: [42, 'x'.repeat(MAX_AUDIT_FINDING_CHARS + 50), ...Array(20).fill('y')],
    });
    expect(checked?.findings).toHaveLength(MAX_AUDIT_FINDINGS);
    expect(checked?.findings[0]).toHaveLength(MAX_AUDIT_FINDING_CHARS);
  });

  it('rejects a wrong verdict and a non-object', () => {
    expect(checkAuditAnswer({ ...NO_PROPOSAL, verdict: 'maybe' })).toBeUndefined();
    expect(checkAuditAnswer(null)).toBeUndefined();
    expect(checkAuditAnswer('agree')).toBeUndefined();
  });

  it('declares a closed schema', () => {
    expect(APPROVAL_AUDIT_SCHEMA.additionalProperties).toBe(false);
    expect(APPROVAL_AUDIT_SCHEMA.properties.proposals.maxItems).toBe(1);
  });
});
