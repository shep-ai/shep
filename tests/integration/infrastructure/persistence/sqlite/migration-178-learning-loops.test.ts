/**
 * Migration 178 Integration Tests (spec 153 — closed learning loops)
 *
 * Adds the per-space calibration switch on opportunity weights and who
 * adopted / kept a learned-harness version. Additive and idempotent.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createInMemoryDatabase } from '../../../../helpers/database.helper.js';
import { runSQLiteMigrations } from '@/infrastructure/persistence/sqlite/migrations.js';
import { up as up178 } from '@/infrastructure/persistence/sqlite/migrations/178-add-learning-loop-columns.js';

interface ColumnInfo {
  name: string;
  notnull: number;
  dflt_value: string | null;
}

function columns(db: Database.Database, table: string): Map<string, ColumnInfo> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfo[];
  return new Map(rows.map((row) => [row.name, row]));
}

type MigrationArg = Parameters<typeof up178>[0];

describe('Migration 178 — learning loop columns', () => {
  let db: Database.Database;

  beforeEach(async () => {
    db = createInMemoryDatabase();
    await runSQLiteMigrations(db);
  });

  afterEach(() => db.close());

  it('adds a nullable opportunity_weights.calibrate_estimates column', () => {
    const column = columns(db, 'opportunity_weights').get('calibrate_estimates');
    expect(column).toBeDefined();
    expect(column?.notnull).toBe(0);
    expect(column?.dflt_value).toBeNull();
  });

  it.each(['adopted_by', 'regression_kept_at', 'regression_kept_by'])(
    'adds a nullable learned_harness_versions.%s column',
    (name) => {
      const column = columns(db, 'learned_harness_versions').get(name);
      expect(column).toBeDefined();
      expect(column?.notnull).toBe(0);
    }
  );

  it('is idempotent', async () => {
    await expect(up178({ context: db } as MigrationArg)).resolves.toBeUndefined();
    expect(columns(db, 'learned_harness_versions').has('adopted_by')).toBe(true);
  });
});
