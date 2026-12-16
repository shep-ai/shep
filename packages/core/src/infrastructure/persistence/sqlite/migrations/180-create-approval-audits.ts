/**
 * Migration 180: approval_audits (spec 154 — independent approval audit).
 *
 * One row per approval that closed without a person, holding both the subject
 * and, once audited, the verdict. Timestamps are unix milliseconds. Indexes:
 * `(feature_id, verdict, resolution)` answers the merge hold, `(status,
 * created_at)` drains the due queue oldest first. Additive and idempotent.
 */

import type { MigrationParams } from 'umzug';
import type Database from 'better-sqlite3';

const TABLE = `
  CREATE TABLE IF NOT EXISTS approval_audits (
    id                      TEXT PRIMARY KEY,
    feature_id              TEXT NOT NULL,
    agent_run_id            TEXT NOT NULL,
    gate                    TEXT NOT NULL,
    mechanism               TEXT NOT NULL,
    actor_id                TEXT,
    scope_type              TEXT NOT NULL,
    scope_id                TEXT,
    guardrail_rule_id       TEXT,
    supervisor_decision_id  TEXT,
    checkpoint_commit       TEXT,
    approved_at             INTEGER NOT NULL,
    sampled                 INTEGER NOT NULL,
    always_audit            INTEGER NOT NULL,
    status                  TEXT NOT NULL,
    skip_reason             TEXT,
    verdict                 TEXT,
    severity                TEXT,
    findings                TEXT,
    proposal_kind           TEXT,
    proposal_rule_id        TEXT,
    proposal_value          TEXT,
    previous_rules_json     TEXT,
    auditor_agent_type      TEXT,
    auditor_model_id        TEXT,
    independence            TEXT,
    evidence_source         TEXT,
    holds_merge             INTEGER NOT NULL DEFAULT 0,
    resolution              TEXT NOT NULL,
    audited_at              INTEGER,
    error                   TEXT,
    created_at              INTEGER NOT NULL,
    updated_at              INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_approval_audits_hold
    ON approval_audits (feature_id, verdict, resolution);
  CREATE INDEX IF NOT EXISTS idx_approval_audits_due
    ON approval_audits (status, created_at);
`;

export async function up({ context: db }: MigrationParams<Database.Database>): Promise<void> {
  db.exec(TABLE);
}

export async function down(_params: MigrationParams<Database.Database>): Promise<void> {
  // Additive migration: an unused table is harmless to an older build.
}
