/**
 * Settings ⇄ row mapping for ApprovalAuditConfig (spec 154, migration 179).
 *
 * Stored as JSON; NULL means "never configured" and reads back as undefined.
 * Every read goes through `resolveApprovalAuditConfig`, so partial or
 * hand-edited JSON still yields valid defaults and clamped ranges.
 */

import type { ApprovalAuditConfig } from '../../../../domain/generated/output.js';
import { resolveApprovalAuditConfig } from '../../../../domain/shared/approval-audit-config.js';

export interface SettingsApprovalAuditRow {
  approval_audit_config?: string | null;
}

export function approvalAuditToRow(
  config: ApprovalAuditConfig | undefined
): SettingsApprovalAuditRow {
  return { approval_audit_config: config ? JSON.stringify(config) : null };
}

export function approvalAuditFromRow(
  row: SettingsApprovalAuditRow
): ApprovalAuditConfig | undefined {
  if (row.approval_audit_config === null || row.approval_audit_config === undefined) {
    return undefined;
  }
  try {
    return resolveApprovalAuditConfig(
      JSON.parse(row.approval_audit_config) as Partial<ApprovalAuditConfig>
    );
  } catch {
    return undefined;
  }
}
