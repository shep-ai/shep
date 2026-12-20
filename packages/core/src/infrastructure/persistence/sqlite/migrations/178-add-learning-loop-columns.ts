/**
 * Migration 178: the closed learning loops (spec 153).
 *
 * `opportunity_weights.calibrate_estimates` is the per-space switch for
 * outcome calibration of scores and the line; NULL means on.
 *
 * `learned_harness_versions.adopted_by` records who adopted a version
 * (`policy` or a person's actor id) so only the policy's own adoptions are
 * rolled back automatically; NULL on older rows counts as a person.
 * `regression_kept_at` / `regression_kept_by` record a person's choice to keep
 * a regressed version.
 *
 * Additive and idempotent.
 */

import type { MigrationParams } from 'umzug';
import type Database from 'better-sqlite3';
import { addColumn } from '../add-column.js';

export async function up({ context: db }: MigrationParams<Database.Database>): Promise<void> {
  addColumn(db, 'opportunity_weights', 'calibrate_estimates', 'INTEGER');
  addColumn(db, 'learned_harness_versions', 'adopted_by', 'TEXT');
  addColumn(db, 'learned_harness_versions', 'regression_kept_at', 'INTEGER');
  addColumn(db, 'learned_harness_versions', 'regression_kept_by', 'TEXT');
}

export async function down(_params: MigrationParams<Database.Database>): Promise<void> {
  // Additive migration: nullable columns are harmless to an older build.
}
