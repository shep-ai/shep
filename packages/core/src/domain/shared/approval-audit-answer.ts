/**
 * The auditor's answer (spec 154): the JSON schema it must fill and the check
 * that turns untrusted model output into a verdict.
 *
 * Nothing in an answer is executed. Enums must match exactly, findings are
 * capped plain text, and at most one tightening proposal survives — only on a
 * disagreement, and only when it parses. An invalid proposal is dropped while
 * the verdict is kept; an invalid verdict makes the whole answer invalid,
 * which the caller records as Inconclusive (never Agree).
 *
 * Pure: no I/O. No .js extension: the web package consumes this subtree as
 * raw TypeScript.
 */

import {
  ApprovalAuditSeverity,
  ApprovalAuditVerdict,
  GuardrailTighteningKind,
} from '../generated/output';
import { parseTighteningProposal, type TighteningProposal } from './guardrail-tightening';

/** Most findings kept from one answer. */
export const MAX_AUDIT_FINDINGS = 10;
/** Longest finding kept, in characters. */
export const MAX_AUDIT_FINDING_CHARS = 500;
/** Most proposals an answer may carry. */
export const MAX_AUDIT_PROPOSALS = 1;

const DEFAULT_DISAGREE_SEVERITY = ApprovalAuditSeverity.Medium;

export const APPROVAL_AUDIT_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: Object.values(ApprovalAuditVerdict) },
    severity: { type: 'string', enum: Object.values(ApprovalAuditSeverity) },
    findings: {
      type: 'array',
      maxItems: MAX_AUDIT_FINDINGS,
      items: { type: 'string' },
    },
    proposals: {
      type: 'array',
      maxItems: MAX_AUDIT_PROPOSALS,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: Object.values(GuardrailTighteningKind) },
          ruleId: { type: 'string' },
          value: { type: 'string' },
          gate: { type: 'string' },
        },
        required: ['kind', 'ruleId', 'value', 'gate'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdict', 'severity', 'findings', 'proposals'],
  additionalProperties: false,
} as const;

export interface CheckedAuditAnswer {
  verdict: ApprovalAuditVerdict;
  /** Only on a disagreement. */
  severity?: ApprovalAuditSeverity;
  findings: string[];
  /** Only on a disagreement, and only when it parsed. */
  proposal?: TighteningProposal;
}

function oneOf<T extends string>(values: Record<string, T>, value: unknown): T | undefined {
  return (Object.values(values) as unknown[]).includes(value) ? (value as T) : undefined;
}

function findingsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((f): f is string => typeof f === 'string')
    .map((f) => f.trim().slice(0, MAX_AUDIT_FINDING_CHARS))
    .filter((f) => f.length > 0)
    .slice(0, MAX_AUDIT_FINDINGS);
}

function proposalOf(raw: unknown): TighteningProposal | undefined {
  if (!Array.isArray(raw) || raw.length !== MAX_AUDIT_PROPOSALS) return undefined;
  return parseTighteningProposal(raw[0]);
}

/** The verdict an answer carries, or undefined when the answer is unusable. */
export function checkAuditAnswer(raw: unknown): CheckedAuditAnswer | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const answer = raw as Record<string, unknown>;
  const verdict = oneOf(ApprovalAuditVerdict, answer.verdict);
  if (!verdict) return undefined;
  const findings = findingsOf(answer.findings);
  if (verdict !== ApprovalAuditVerdict.Disagree) return { verdict, findings };
  const proposal = proposalOf(answer.proposals);
  return {
    verdict,
    severity: oneOf(ApprovalAuditSeverity, answer.severity) ?? DEFAULT_DISAGREE_SEVERITY,
    findings,
    ...(proposal !== undefined && { proposal }),
  };
}
