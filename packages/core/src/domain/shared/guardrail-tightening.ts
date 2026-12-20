/**
 * Guardrail tightening algebra (spec 154).
 *
 * An auditor that disagrees with an automatic approval may propose ONE change
 * that makes automatic approval stricter. `applyTightening` performs it and
 * `isTightening` proves the result is no looser than the input, so a proposal
 * built from untrusted model output can never widen what is auto-approved.
 *
 * Guardrail evaluation is conjunctive (every matching rule must pass) and a
 * gate with no matching rule escalates to a person. So: keeping every rule
 * with equal or lower limits, a superset of blocked paths, CI never
 * un-required and auto-approval never turned on is tighter; an added rule is
 * tighter only when it cannot be the first rule to cover a gate, or when it
 * does not auto-approve.
 *
 * Pure: no I/O. No .js extension: the web package consumes this subtree as raw
 * TypeScript.
 */

import {
  GuardrailGateType,
  GuardrailTighteningKind,
  type GuardrailRule,
} from '../generated/output';
import { isGuardrailGateType } from './guardrail-rules';

export interface TighteningProposal {
  kind: GuardrailTighteningKind;
  /** Rule the proposal targets; absent when AddBlockedPath adds a rule. */
  ruleId?: string;
  /** Limit (whole number) or glob, depending on the kind. */
  value?: string;
  /** Gate of a rule AddBlockedPath adds; defaults to all gates. */
  gate?: GuardrailGateType;
}

export type TighteningResult =
  | { ok: true; rules: GuardrailRule[] }
  | { ok: false; reason: TighteningRefusal };

export enum TighteningRefusal {
  UnknownRule = 'unknown-rule',
  InvalidValue = 'invalid-value',
  NoChange = 'no-change',
  InboxOnly = 'inbox-only',
  NotTighter = 'not-tighter',
}

/** Longest rule id or glob accepted from an auditor. */
export const MAX_TIGHTENING_TEXT_CHARS = 200;

/** Gates a person can pre-authorize (allowPrd / allowPlan / allowMerge). */
const PRE_AUTHORIZABLE_GATES: readonly string[] = [
  GuardrailGateType.prd,
  GuardrailGateType.plan,
  GuardrailGateType.merge,
];

const ADDED_RULE_PREFIX = 'audit-blocked-';

/** Kinds only a person may apply: they change the user's own gate choices. */
export function isInboxOnly(kind: GuardrailTighteningKind): boolean {
  return kind === GuardrailTighteningKind.DisablePreAuthorizedGate;
}

function positiveInteger(value: string | undefined): number | undefined {
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const t = value.trim();
  return t && t.length <= MAX_TIGHTENING_TEXT_CHARS ? t : undefined;
}

const KINDS_NEEDING_RULE: readonly GuardrailTighteningKind[] = [
  GuardrailTighteningKind.LowerMaxDiffLines,
  GuardrailTighteningKind.LowerMaxFilesChanged,
  GuardrailTighteningKind.RequireCiPass,
  GuardrailTighteningKind.DisableAutoApprove,
];

const KINDS_WITH_LIMIT: readonly GuardrailTighteningKind[] = [
  GuardrailTighteningKind.LowerMaxDiffLines,
  GuardrailTighteningKind.LowerMaxFilesChanged,
];

/**
 * A proposal from untrusted input, or undefined when it is malformed. Empty
 * strings count as absent (the answer schema requires every field).
 */
export function parseTighteningProposal(raw: unknown): TighteningProposal | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const kind = (Object.values(GuardrailTighteningKind) as unknown[]).includes(r.kind)
    ? (r.kind as GuardrailTighteningKind)
    : undefined;
  if (!kind) return undefined;
  const ruleId = text(r.ruleId);
  const value = text(r.value);
  const gateText = text(r.gate);
  const gate = gateText && isGuardrailGateType(gateText) ? gateText : undefined;
  if (gateText && !gate) return undefined;

  if (KINDS_NEEDING_RULE.includes(kind) && !ruleId) return undefined;
  if (KINDS_WITH_LIMIT.includes(kind) && positiveInteger(value) === undefined) return undefined;
  if (kind === GuardrailTighteningKind.AddBlockedPath && !value) return undefined;
  if (
    kind === GuardrailTighteningKind.DisablePreAuthorizedGate &&
    (!value || !PRE_AUTHORIZABLE_GATES.includes(value))
  ) {
    return undefined;
  }
  return {
    kind,
    ...(ruleId !== undefined && { ruleId }),
    ...(value !== undefined && { value }),
    ...(gate !== undefined && { gate }),
  };
}

function refuse(reason: TighteningRefusal): TighteningResult {
  return { ok: false, reason };
}

function lowerLimit(
  rule: GuardrailRule,
  key: 'maxDiffLines' | 'maxFilesChanged',
  value: string | undefined
): GuardrailRule | TighteningRefusal {
  const limit = positiveInteger(value);
  if (limit === undefined) return TighteningRefusal.InvalidValue;
  const current = rule[key];
  if (current !== undefined && limit >= current) return TighteningRefusal.NoChange;
  return { ...rule, [key]: limit };
}

function changeRule(
  rule: GuardrailRule,
  proposal: TighteningProposal
): GuardrailRule | TighteningRefusal {
  switch (proposal.kind) {
    case GuardrailTighteningKind.LowerMaxDiffLines:
      return lowerLimit(rule, 'maxDiffLines', proposal.value);
    case GuardrailTighteningKind.LowerMaxFilesChanged:
      return lowerLimit(rule, 'maxFilesChanged', proposal.value);
    case GuardrailTighteningKind.AddBlockedPath: {
      const glob = text(proposal.value);
      if (!glob) return TighteningRefusal.InvalidValue;
      const patterns = rule.blockedPathPatterns ?? [];
      if (patterns.includes(glob)) return TighteningRefusal.NoChange;
      return { ...rule, blockedPathPatterns: [...patterns, glob] };
    }
    case GuardrailTighteningKind.RequireCiPass:
      return rule.requireCiPass === true
        ? TighteningRefusal.NoChange
        : { ...rule, requireCiPass: true };
    case GuardrailTighteningKind.DisableAutoApprove:
      return rule.autoApprove ? { ...rule, autoApprove: false } : TighteningRefusal.NoChange;
    case GuardrailTighteningKind.DisablePreAuthorizedGate:
      return TighteningRefusal.InboxOnly;
  }
}

function addedRuleId(rules: readonly GuardrailRule[]): string {
  const ids = new Set(rules.map((r) => r.id));
  let n = rules.length + 1;
  while (ids.has(`${ADDED_RULE_PREFIX}${n}`)) n++;
  return `${ADDED_RULE_PREFIX}${n}`;
}

/** Apply one proposal; the result always passes `isTightening` or is refused. */
export function applyTightening(
  rules: readonly GuardrailRule[],
  proposal: TighteningProposal
): TighteningResult {
  if (isInboxOnly(proposal.kind)) return refuse(TighteningRefusal.InboxOnly);
  let next: GuardrailRule[];
  if (proposal.kind === GuardrailTighteningKind.AddBlockedPath && proposal.ruleId === undefined) {
    const glob = text(proposal.value);
    if (!glob) return refuse(TighteningRefusal.InvalidValue);
    next = [
      ...rules,
      {
        id: addedRuleId(rules),
        gate: proposal.gate ?? GuardrailGateType.all,
        blockedPathPatterns: [glob],
        autoApprove: true,
      },
    ];
  } else {
    const index = rules.findIndex((r) => r.id === proposal.ruleId);
    if (index < 0) return refuse(TighteningRefusal.UnknownRule);
    const changed = changeRule(rules[index], proposal);
    if (typeof changed === 'string') return refuse(changed);
    next = rules.map((r, i) => (i === index ? changed : r));
  }
  return isTightening(rules, next)
    ? { ok: true, rules: next }
    : refuse(TighteningRefusal.NotTighter);
}

function limitKept(before: number | undefined, after: number | undefined): boolean {
  return before === undefined || (after !== undefined && after <= before);
}

function ruleKept(before: GuardrailRule, after: GuardrailRule): boolean {
  const afterPatterns = new Set(after.blockedPathPatterns ?? []);
  return (
    after.gate === before.gate &&
    limitKept(before.maxDiffLines, after.maxDiffLines) &&
    limitKept(before.maxFilesChanged, after.maxFilesChanged) &&
    (before.blockedPathPatterns ?? []).every((p) => afterPatterns.has(p)) &&
    (before.requireCiPass !== true || after.requireCiPass === true) &&
    (before.autoApprove || !after.autoApprove)
  );
}

const CONCRETE_GATES: readonly GuardrailGateType[] = [
  GuardrailGateType.prd,
  GuardrailGateType.plan,
  GuardrailGateType.merge,
];

function covers(rule: GuardrailRule, gate: GuardrailGateType): boolean {
  return rule.gate === gate || rule.gate === GuardrailGateType.all;
}

/** An added rule may not be the first to let a gate auto-approve. */
function addedRuleKept(before: readonly GuardrailRule[], added: GuardrailRule): boolean {
  if (!added.autoApprove) return true;
  return CONCRETE_GATES.filter((g) => covers(added, g)).every((g) =>
    before.some((r) => covers(r, g))
  );
}

/** True when `after` auto-approves nothing `before` would not. */
export function isTightening(
  before: readonly GuardrailRule[],
  after: readonly GuardrailRule[]
): boolean {
  const afterById = new Map(after.map((r) => [r.id, r]));
  for (const rule of before) {
    const kept = afterById.get(rule.id);
    if (!kept || !ruleKept(rule, kept)) return false;
  }
  const beforeIds = new Set(before.map((r) => r.id));
  return after.filter((r) => !beforeIds.has(r.id)).every((r) => addedRuleKept(before, r));
}
