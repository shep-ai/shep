/**
 * Migration 179: independent approval audit settings (spec 154).
 *
 * `feature_flag_approval_audit` defaults to 0, so nothing is recorded or
 * audited until a user turns it on. `approval_audit_config` holds
 * ApprovalAuditConfig as JSON; NULL means every default, resolved by
 * `resolveApprovalAuditConfig`.
 *
 * Additive and idempotent.
 */

import type { MigrationParams } from 'umzug';
import type Database from 'better-sqlite3';
import { addColumn } from '../add-column.js';

export async function up({ context: db }: MigrationParams<Database.Database>): Promise<void> {
  addColumn(db, 'settings', 'feature_flag_approval_audit', 'INTEGER NOT NULL DEFAULT 0');
  addColumn(db, 'settings', 'approval_audit_config', 'TEXT');
}

export async function down(_params: MigrationParams<Database.Database>): Promise<void> {
  // Additive migration: columns with defaults are harmless to an older build.
}
