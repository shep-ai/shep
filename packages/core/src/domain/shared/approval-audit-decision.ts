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
  DecisionKind,
  DecisionResponseMode,
  GuardrailTighteningKind,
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

/** What a person can answer about an audit's tightening. */
export enum AuditDecisionAnswer {
  Apply = 'apply',
  Dismiss = 'dismiss',
  Keep = 'keep',
  Revert = 'revert',
}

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

const OPTION_ANSWERS: readonly [string, AuditDecisionAnswer][] = [
  [AUDIT_APPLY_OPTION_ID, AuditDecisionAnswer.Apply],
  [AUDIT_DISMISS_OPTION_ID, AuditDecisionAnswer.Dismiss],
  [AUDIT_KEEP_OPTION_ID, AuditDecisionAnswer.Keep],
  [AUDIT_REVERT_OPTION_ID, AuditDecisionAnswer.Revert],
];

export interface AuditDecisionVerdict {
  auditId: string;
  answer: AuditDecisionAnswer;
}

/** Read the answer from responses; undefined when they do not answer an audit. */
export function auditVerdictFromResponses(
  responses: readonly DecisionResponse[]
): AuditDecisionVerdict | undefined {
  const response = responses.find((r) => r.questionId.startsWith(APPROVAL_AUDIT_QUESTION_PREFIX));
  if (!response) return undefined;
  const auditId = response.questionId.slice(APPROVAL_AUDIT_QUESTION_PREFIX.length);
  const match = OPTION_ANSWERS.find(([optionId]) => response.optionIds.includes(optionId));
  return match ? { auditId, answer: match[1] } : undefined;
}
