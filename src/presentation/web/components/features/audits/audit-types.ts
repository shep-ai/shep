/**
 * Shapes the /audits components share (spec 154), serialisable across the
 * server/client boundary: dates are ISO strings and the actions a person may
 * take are decided in core (`auditActions`), never in a component.
 */

import type {
  ApprovalAuditAction,
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism,
  GuardrailGateType,
} from '@shepai/core/domain/generated/output';
import type { ApprovalAuditSummary } from '@shepai/core/application/use-cases/approval-audit/get-approval-audit-summary.use-case';

export interface AuditRow {
  id: string;
  featureId: string;
  featureName?: string;
  gate: GuardrailGateType;
  mechanism: AutomaticApprovalMechanism;
  status: ApprovalAuditStatus;
  verdict?: ApprovalAuditVerdict;
  severity?: ApprovalAuditSeverity;
  independence?: AuditorIndependence;
  evidenceSource?: ApprovalAuditEvidenceSource;
  findings: string[];
  proposal?: string;
  resolution: ApprovalAuditResolution;
  holdsMerge: boolean;
  approvedAt: string;
  actions: ApprovalAuditAction[];
  /** Can be run now (`auditOne`). */
  canRun: boolean;
}

export type AuditSummary = ApprovalAuditSummary;

/** The audit fields whose stored value has a readable label under `audits.values`. */
export type AuditValueField =
  | 'gate'
  | 'mechanism'
  | 'status'
  | 'verdict'
  | 'severity'
  | 'independence'
  | 'evidence'
  | 'resolution';

/** Translation key for a stored audit value, so no surface prints a raw enum value. */
export function auditValueKey(field: AuditValueField, value: string): string {
  return `audits.values.${field}.${value}`;
}

export const SHORT_ID_LENGTH = 8;
export const PERCENT = 100;

export function shortId(id: string): string {
  return id.slice(0, SHORT_ID_LENGTH);
}
