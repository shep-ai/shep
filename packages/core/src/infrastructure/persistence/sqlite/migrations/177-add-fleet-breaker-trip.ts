/**
 * Migration 177: the recorded fleet circuit breaker trip (spec 152).
 *
 * `settings.workflow_breaker_trip` holds the open trip as JSON
 * (`{ trippedAt, reason, trigger }`), NULL when none was ever recorded. It is
 * written only by the guarded `recordBreakerTrip` UPDATE so concurrent
 * evaluators record — and announce — a trip exactly once, and it is closed by
 * the acknowledgement `shep fleet resume` stamps.
 *
 * `settings.notif_evt_fleet_breaker_tripped` is the per-event notification
 * toggle for a trip, on by default.
 *
 * Additive and idempotent.
 */

import type { MigrationParams } from 'umzug';
import type Database from 'better-sqlite3';
import { addColumn } from '../add-column.js';

export async function up({ context: db }: MigrationParams<Database.Database>): Promise<void> {
  addColumn(db, 'settings', 'workflow_breaker_trip', 'TEXT');
  addColumn(db, 'settings', 'notif_evt_fleet_breaker_tripped', 'INTEGER NOT NULL DEFAULT 1');
}

export async function down(_params: MigrationParams<Database.Database>): Promise<void> {
  // Additive migration: nullable / defaulted columns are harmless to an older build.
}
