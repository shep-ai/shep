/** Approval audit repository (output port) — spec 154. */

import type {
  ApprovalAudit,
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism,
  SupervisorScopeType,
} from '../../../../domain/generated/output.js';

export interface ApprovalAuditFilter {
  featureId?: string;
  /** Only these features; an empty list matches nothing. */
  featureIds?: readonly string[];
  verdict?: ApprovalAuditVerdict;
  resolution?: ApprovalAuditResolution;
  mechanism?: AutomaticApprovalMechanism;
  status?: ApprovalAuditStatus;
  scopeType?: SupervisorScopeType;
  scopeId?: string;
  /** Approved at or after this time. */
  since?: Date;
  limit?: number;
}

export interface IApprovalAuditRepository {
  create(audit: ApprovalAudit): Promise<void>;
  /** Writes every column of an existing audit. */
  update(audit: ApprovalAudit): Promise<void>;
  findById(id: string): Promise<ApprovalAudit | null>;
  /** Pending audits, oldest first. */
  listDue(limit?: number): Promise<ApprovalAudit[]>;
  /** Running audits last updated before `before` (a run that never finished). */
  listRunningBefore(before: Date): Promise<ApprovalAudit[]>;
  /** Newest approval first. */
  list(filter?: ApprovalAuditFilter): Promise<ApprovalAudit[]>;
  /** Audits that produced a verdict at or after `since`, plus those running now. */
  countAuditedSince(since: Date): Promise<number>;
  /**
   * The Disagree audit holding this feature's automatic merge, if any: one a
   * person has not resolved yet (Open, or Applied by the policy and waiting
   * for Keep or Revert).
   */
  findOpenHold(featureId: string): Promise<ApprovalAudit | null>;
}
