/**
 * Migration 177 Integration Tests (spec 152 — autonomous fleet breaker)
 *
 * Adds the recorded breaker trip (JSON, NULL = none) and the per-event
 * notification toggle for a trip (default on). Additive and idempotent.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createInMemoryDatabase } from '../../../../helpers/database.helper.js';
import { runSQLiteMigrations } from '@/infrastructure/persistence/sqlite/migrations.js';
import { up as up177 } from '@/infrastructure/persistence/sqlite/migrations/177-add-fleet-breaker-trip.js';

interface ColumnInfo {
  name: string;
  notnull: number;
  dflt_value: string | null;
}

function columns(db: Database.Database): Map<string, ColumnInfo> {
  const rows = db.prepare('PRAGMA table_info(settings)').all() as ColumnInfo[];
  return new Map(rows.map((row) => [row.name, row]));
}

type MigrationArg = Parameters<typeof up177>[0];

describe('Migration 177 — fleet breaker trip', () => {
  let db: Database.Database;

  beforeEach(async () => {
    db = createInMemoryDatabase();
    await runSQLiteMigrations(db);
  });

  afterEach(() => db.close());

  it('adds a nullable workflow_breaker_trip column', () => {
    const column = columns(db).get('workflow_breaker_trip');
    expect(column).toBeDefined();
    expect(column?.notnull).toBe(0);
    expect(column?.dflt_value).toBeNull();
  });

  it('adds notif_evt_fleet_breaker_tripped defaulting to on', () => {
    const column = columns(db).get('notif_evt_fleet_breaker_tripped');
    expect(column).toBeDefined();
    expect(column?.dflt_value).toBe('1');
  });

  it('is idempotent', async () => {
    await expect(up177({ context: db } as MigrationArg)).resolves.toBeUndefined();
    expect(columns(db).has('workflow_breaker_trip')).toBe(true);
  });
});
