/**
 * A guardrail tightening as a Decision (spec 154, kind GuardrailTightening).
 *
 * Two shapes share one question id (`approval-audit:<auditId>`), so an answer
 * from any inbox (web, CLI, TUI, MCP) maps back to exactly one audit:
 *
 * - proposed: Apply the tightening, or Dismiss the disagreement;
 * - applied automatically: Keep it, or Revert to the rules before it.
 *
 * The question states the gate, the mechanism and the proposed change; it
 * never quotes the diff or the auditor's findings, which stay on the audit.
 *
 * Pure: no I/O. No .js extension: the web package consumes this subtree as
 * raw TypeScript.
 */

import {
  ApprovalAuditAction,
  DecisionKind,
  DecisionResponseMode,
  GuardrailTighteningKind,
  type ApprovalAudit,
  type AutomaticApprovalMechanism,
  type Decision,
  type DecisionResponse,
  type GuardrailGateType,
} from '../generated/output';
import type { TighteningProposal } from './guardrail-tightening';

export const APPROVAL_AUDIT_QUESTION_PREFIX = 'approval-audit:';
export const AUDIT_APPLY_OPTION_ID = 'apply';
export const AUDIT_DISMISS_OPTION_ID = 'dismiss';
export const AUDIT_KEEP_OPTION_ID = 'keep';
export const AUDIT_REVERT_OPTION_ID = 'revert';

const CHANGE_TEXT: Record<GuardrailTighteningKind, (p: TighteningProposal) => string> = {
  [GuardrailTighteningKind.LowerMaxDiffLines]: (p) =>
    `lower rule ${p.ruleId}'s diff limit to ${p.value} lines`,
  [GuardrailTighteningKind.LowerMaxFilesChanged]: (p) =>
    `lower rule ${p.ruleId}'s file limit to ${p.value} files`,
  [GuardrailTighteningKind.AddBlockedPath]: (p) =>
    p.ruleId
      ? `block ${p.value} in rule ${p.ruleId}`
      : `add a rule blocking ${p.value} at the ${p.gate ?? 'all'} gate`,
  [GuardrailTighteningKind.RequireCiPass]: (p) => `require passing CI in rule ${p.ruleId}`,
  [GuardrailTighteningKind.DisableAutoApprove]: (p) =>
    `stop rule ${p.ruleId} from approving on its own`,
  [GuardrailTighteningKind.DisablePreAuthorizedGate]: (p) =>
    `stop pre-approving the ${p.value} gate`,
};

/**
 * The tightening an audit carries, rebuilt from its stored fields; a rule the
 * proposal adds goes on the audited gate.
 */
export function proposalOfAudit(
  audit: Pick<ApprovalAudit, 'proposalKind' | 'proposalRuleId' | 'proposalValue' | 'gate'>
): TighteningProposal | undefined {
  if (audit.proposalKind === undefined) return undefined;
  return {
    kind: audit.proposalKind,
    ...(audit.proposalRuleId !== undefined && { ruleId: audit.proposalRuleId }),
    ...(audit.proposalValue !== undefined && { value: audit.proposalValue }),
    ...(audit.proposalRuleId === undefined && { gate: audit.gate }),
  };
}

/** One plain sentence describing the proposed change. */
export function describeTightening(proposal: TighteningProposal): string {
  return CHANGE_TEXT[proposal.kind](proposal);
}

export interface AuditQuestionFacts {
  gate: GuardrailGateType;
  mechanism: AutomaticApprovalMechanism;
  proposal: TighteningProposal;
}

export function proposedQuestionText(f: AuditQuestionFacts): string {
  return (
    `An independent audit disagreed with an automatic approval of the ${f.gate} gate ` +
    `(${f.mechanism}). It proposes to ${describeTightening(f.proposal)}. ` +
    'Apply it, or dismiss the disagreement?'
  );
}

export function appliedQuestionText(f: AuditQuestionFacts): string {
  return (
    `An independent audit disagreed with an automatic approval of the ${f.gate} gate ` +
    `(${f.mechanism}), and the policy already applied its proposal to ` +
    `${describeTightening(f.proposal)}. Keep it, or revert to the rules before it?`
  );
}

function decision(id: string, auditId: string, question: string, applied: boolean): Decision {
  return {
    id,
    kind: DecisionKind.GuardrailTightening,
    responseMode: DecisionResponseMode.Async,
    title: 'An audit disagreed with an automatic approval',
    questions: [
      {
        id: `${APPROVAL_AUDIT_QUESTION_PREFIX}${auditId}`,
        header: 'Audit',
        question,
        multiSelect: false,
        allowCustom: false,
        options: applied
          ? [
              {
                id: AUDIT_KEEP_OPTION_ID,
                label: 'Keep',
                description: 'Keep the stricter rule',
              },
              {
                id: AUDIT_REVERT_OPTION_ID,
                label: 'Revert',
                description: 'Restore the rules exactly as they were',
              },
            ]
          : [
              {
                id: AUDIT_APPLY_OPTION_ID,
                label: 'Apply',
                description: 'Make automatic approval stricter as proposed',
              },
              {
                id: AUDIT_DISMISS_OPTION_ID,
                label: 'Dismiss',
                description: 'Keep the rules; the disagreement stays on the audit',
              },
            ],
      },
    ],
  };
}

export function buildProposedTighteningDecision(
  id: string,
  auditId: string,
  question: string
): Decision {
  return decision(id, auditId, question, false);
}

export function buildAppliedTighteningDecision(
  id: string,
  auditId: string,
  question: string
): Decision {
  return decision(id, auditId, question, true);
}

/** Keep means "leave the applied tightening in place": an acknowledgement. */
const OPTION_ACTIONS: readonly [string, ApprovalAuditAction][] = [
  [AUDIT_APPLY_OPTION_ID, ApprovalAuditAction.Apply],
  [AUDIT_DISMISS_OPTION_ID, ApprovalAuditAction.Dismiss],
  [AUDIT_KEEP_OPTION_ID, ApprovalAuditAction.Acknowledge],
  [AUDIT_REVERT_OPTION_ID, ApprovalAuditAction.Revert],
];

export interface AuditDecisionVerdict {
  auditId: string;
  action: ApprovalAuditAction;
}

/** Read the answer from responses; undefined when they do not answer an audit. */
export function auditVerdictFromResponses(
  responses: readonly DecisionResponse[]
): AuditDecisionVerdict | undefined {
  const response = responses.find((r) => r.questionId.startsWith(APPROVAL_AUDIT_QUESTION_PREFIX));
  if (!response) return undefined;
  const auditId = response.questionId.slice(APPROVAL_AUDIT_QUESTION_PREFIX.length);
  const match = OPTION_ACTIONS.find(([optionId]) => response.optionIds.includes(optionId));
  return match ? { auditId, action: match[1] } : undefined;
}
