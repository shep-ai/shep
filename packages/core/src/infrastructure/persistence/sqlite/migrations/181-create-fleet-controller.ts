/**
 * Migration 181: the autonomous fleet controller (spec 155).
 *
 * `fleet_controller_policy` holds the controller's single policy row (a missing
 * row reads as the defaults), `fleet_control_decisions` every decision it made
 * and `fleet_admission_holds` the time-capped holds it placed. Arrays are JSON
 * text, timestamps epoch milliseconds. `feature_flag_fleet_controller` defaults
 * to 0, so nothing runs until a user turns the controller on.
 *
 * Additive and idempotent.
 */

import type { MigrationParams } from 'umzug';
import type Database from 'better-sqlite3';
import { addColumn } from '../add-column.js';

const TABLES = `
  CREATE TABLE IF NOT EXISTS fleet_controller_policy (
    id                            TEXT PRIMARY KEY,
    mode                          TEXT NOT NULL,
    min_decision_interval_minutes INTEGER NOT NULL,
    max_position_shift            INTEGER NOT NULL,
    max_queue_wait_minutes        INTEGER NOT NULL,
    hold_min_failures             INTEGER NOT NULL,
    hold_min_sample               INTEGER NOT NULL,
    hold_failure_rate_percent     INTEGER NOT NULL,
    hold_max_minutes              INTEGER NOT NULL,
    max_retries_per_tick          INTEGER NOT NULL,
    max_auto_retries_per_feature  INTEGER NOT NULL,
    created_at                    INTEGER NOT NULL,
    updated_at                    INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS fleet_control_decisions (
    id                    TEXT PRIMARY KEY,
    kind                  TEXT NOT NULL,
    batch_id              TEXT NOT NULL,
    status                TEXT NOT NULL,
    mode                  TEXT NOT NULL,
    rationale             TEXT NOT NULL,
    evidence_fingerprint  TEXT NOT NULL,
    admission_order       TEXT,
    hold_id               TEXT,
    hold_scope            TEXT,
    hold_agent_type       TEXT,
    hold_repository_path  TEXT,
    hold_minutes          INTEGER,
    retry_feature_ids     TEXT,
    retry_agent_run_ids   TEXT,
    retry_result          TEXT,
    failure_reason        TEXT,
    applied_at            INTEGER,
    expires_at            INTEGER,
    overridden_at         INTEGER,
    created_at            INTEGER NOT NULL,
    updated_at            INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_control_decisions_status
    ON fleet_control_decisions (status, created_at);
  CREATE TABLE IF NOT EXISTS fleet_admission_holds (
    id               TEXT PRIMARY KEY,
    scope            TEXT NOT NULL,
    agent_type       TEXT,
    repository_path  TEXT,
    reason           TEXT NOT NULL,
    decision_id      TEXT NOT NULL,
    expires_at       INTEGER NOT NULL,
    lifted_at        INTEGER,
    created_at       INTEGER NOT NULL,
    updated_at       INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_fleet_admission_holds_active
    ON fleet_admission_holds (scope, lifted_at, expires_at);
`;

export async function up({ context: db }: MigrationParams<Database.Database>): Promise<void> {
  db.exec(TABLES);
  addColumn(db, 'settings', 'feature_flag_fleet_controller', 'INTEGER NOT NULL DEFAULT 0');
}

export async function down(_params: MigrationParams<Database.Database>): Promise<void> {
  // Additive migration: unused tables and a defaulted column are harmless to an older build.
}
