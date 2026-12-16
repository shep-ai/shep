/**
 * Approval audit settings: defaults and bounds (spec 154).
 *
 * `Settings.approvalAudit` is optional and may be partial or hand-edited.
 * Every reader goes through `resolveApprovalAuditConfig`, so the defaults and
 * the valid ranges live in one place.
 */

// No .js extension: the web package consumes this subtree as raw TypeScript.
import {
  AgentType,
  GuardrailTighteningPolicy,
  type ApprovalAuditConfig,
} from '../generated/output';

/** Share of approvals outside the always-audit categories audited by default. */
export const DEFAULT_AUDIT_SAMPLE_RATE = 0.2;

/** Audits run in any rolling 24 hours by default. */
export const DEFAULT_MAX_AUDITS_PER_DAY = 20;

/** The largest daily budget a user may set; each audit is one model call. */
export const MAX_AUDITS_PER_DAY_LIMIT = 200;

export const MIN_AUDIT_SAMPLE_RATE = 0;
export const MAX_AUDIT_SAMPLE_RATE = 1;

export const DEFAULT_APPROVAL_AUDIT_CONFIG: Readonly<ApprovalAuditConfig> = Object.freeze({
  sampleRate: DEFAULT_AUDIT_SAMPLE_RATE,
  maxAuditsPerDay: DEFAULT_MAX_AUDITS_PER_DAY,
  holdMergeOnDisagreement: true,
  tighteningPolicy: GuardrailTighteningPolicy.Propose,
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function oneOf<T extends string>(values: Record<string, T>, value: unknown): T | undefined {
  return (Object.values(values) as unknown[]).includes(value) ? (value as T) : undefined;
}

/** Clamp a sample rate into 0..1; a non-number falls back to the default. */
export function clampSampleRate(value: unknown): number {
  return finite(value)
    ? clamp(value, MIN_AUDIT_SAMPLE_RATE, MAX_AUDIT_SAMPLE_RATE)
    : DEFAULT_AUDIT_SAMPLE_RATE;
}

/** Clamp a daily budget into 0..MAX_AUDITS_PER_DAY_LIMIT as a whole number. */
export function clampAuditsPerDay(value: unknown): number {
  return finite(value)
    ? clamp(Math.round(value), 0, MAX_AUDITS_PER_DAY_LIMIT)
    : DEFAULT_MAX_AUDITS_PER_DAY;
}

export function resolveApprovalAuditConfig(
  stored: Partial<ApprovalAuditConfig> | undefined
): ApprovalAuditConfig {
  const s = stored ?? {};
  const auditorAgentType = oneOf(AgentType, s.auditorAgentType);
  const auditorModel =
    typeof s.auditorModel === 'string' && s.auditorModel.trim() ? s.auditorModel.trim() : undefined;
  return {
    sampleRate: clampSampleRate(s.sampleRate),
    maxAuditsPerDay: clampAuditsPerDay(s.maxAuditsPerDay),
    ...(auditorAgentType !== undefined && { auditorAgentType }),
    ...(auditorModel !== undefined && { auditorModel }),
    holdMergeOnDisagreement:
      typeof s.holdMergeOnDisagreement === 'boolean'
        ? s.holdMergeOnDisagreement
        : DEFAULT_APPROVAL_AUDIT_CONFIG.holdMergeOnDisagreement,
    tighteningPolicy:
      oneOf(GuardrailTighteningPolicy, s.tighteningPolicy) ??
      DEFAULT_APPROVAL_AUDIT_CONFIG.tighteningPolicy,
  };
}
