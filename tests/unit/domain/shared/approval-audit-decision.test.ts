import { describe, it, expect } from 'vitest';
import {
  APPROVAL_AUDIT_QUESTION_PREFIX,
  AuditDecisionAnswer,
  appliedQuestionText,
  auditVerdictFromResponses,
  buildAppliedTighteningDecision,
  buildProposedTighteningDecision,
  proposedQuestionText,
} from '@/domain/shared/approval-audit-decision.js';
import {
  AutomaticApprovalMechanism,
  DecisionKind,
  GuardrailGateType,
  GuardrailTighteningKind,
} from '@/domain/generated/output.js';

const FACTS = {
  gate: GuardrailGateType.merge,
  mechanism: AutomaticApprovalMechanism.GuardrailAutoApprove,
  proposal: { kind: GuardrailTighteningKind.LowerMaxDiffLines, ruleId: 'r1', value: '200' },
};

describe('approval audit decisions', () => {
  it('asks Apply or Dismiss for a proposal, keyed by the audit id', () => {
    const d = buildProposedTighteningDecision('q-1', 'audit-9', proposedQuestionText(FACTS));
    expect(d.kind).toBe(DecisionKind.GuardrailTightening);
    expect(d.questions[0].id).toBe(`${APPROVAL_AUDIT_QUESTION_PREFIX}audit-9`);
    expect(d.questions[0].options.map((o) => o.id)).toEqual(['apply', 'dismiss']);
    expect(d.questions[0].question).toContain("lower rule r1's diff limit to 200 lines");
  });

  it('asks Keep or Revert for an applied tightening', () => {
    const d = buildAppliedTighteningDecision('q-2', 'audit-9', appliedQuestionText(FACTS));
    expect(d.questions[0].options.map((o) => o.id)).toEqual(['keep', 'revert']);
  });

  it('reads the answer back to the audit', () => {
    expect(
      auditVerdictFromResponses([
        { questionId: `${APPROVAL_AUDIT_QUESTION_PREFIX}audit-9`, optionIds: ['revert'] },
      ])
    ).toEqual({ auditId: 'audit-9', answer: AuditDecisionAnswer.Revert });
    expect(
      auditVerdictFromResponses([{ questionId: 'other:1', optionIds: ['apply'] }])
    ).toBeUndefined();
    expect(
      auditVerdictFromResponses([
        { questionId: `${APPROVAL_AUDIT_QUESTION_PREFIX}a`, optionIds: ['weird'] },
      ])
    ).toBeUndefined();
  });
});
