/**
 * Every column the settings mapper writes must reach the database.
 *
 * The mapper and the repository's INSERT/UPDATE statements are two hand-kept
 * lists. They drifted three times: `ci_watch_enabled`, then the scheduled-
 * workflow notification toggles, `exploration_max_iterations` and
 * `feature_flag_scheduled_workflows` were mapped but never written, so a
 * user's change silently vanished. This pins the two lists together.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { toDatabase } from '@/infrastructure/persistence/sqlite/mappers/settings.mapper.js';
import { SETTINGS_TELEMETRY_COLUMNS } from '@/infrastructure/persistence/sqlite/mappers/settings-telemetry.mapper.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';

const REPOSITORY_SOURCE = readFileSync(
  join(
    process.cwd(),
    'packages/core/src/infrastructure/repositories/sqlite-settings.repository.ts'
  ),
  'utf8'
);

/** Mapped keys that are intentionally not columns any more. */
const NOT_WRITTEN = new Set([
  // Graduated flag; its column was dropped by migration 094.
  'feature_flag_github_import',
]);

function writtenColumns(): string[] {
  return Object.keys(toDatabase(createDefaultSettings())).filter((c) => !NOT_WRITTEN.has(c));
}

function isWritten(column: string): boolean {
  return (
    REPOSITORY_SOURCE.includes(`@${column}`) ||
    REPOSITORY_SOURCE.includes(`'${column}'`) ||
    (SETTINGS_TELEMETRY_COLUMNS as readonly string[]).includes(column)
  );
}

describe('SQLiteSettingsRepository column coverage', () => {
  it('writes every column the mapper produces', () => {
    expect(writtenColumns().filter((column) => !isWritten(column))).toEqual([]);
  });
});
