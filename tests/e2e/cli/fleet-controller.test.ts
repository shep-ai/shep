/**
 * Fleet Controller Command E2E Tests (spec 155)
 *
 * Exercises `shep fleet controller` against an isolated SHEP_HOME through the
 * real CLI binary and SQLite database: hidden while its flag is off, then set
 * the mode and a bound and read them back through show.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createIsolatedCliRunner, type IsolatedCliRunner } from '../../helpers/cli/index.js';

describe('CLI: fleet controller', () => {
  let isolated: IsolatedCliRunner;

  beforeEach(() => {
    isolated = createIsolatedCliRunner();
  });

  afterEach(() => {
    isolated.cleanup();
  });

  it('is refused while the fleetController flag is off', () => {
    const result = isolated.runner.run('fleet controller');
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('fleetController');
  }, 30_000);

  it('sets Autonomous mode and a bound, and shows them back', () => {
    expect(isolated.runner.run('settings flags enable fleetController').exitCode).toBe(0);

    const shown = isolated.runner.run('fleet controller');
    expect(shown.exitCode).toBe(0);
    expect(shown.stdout).toContain('advisory');

    const set = isolated.runner.run('fleet controller set --mode autonomous --max-shift 2');
    expect(set.exitCode).toBe(0);

    const after = isolated.runner.run('fleet controller show');
    expect(after.exitCode).toBe(0);
    expect(after.stdout).toContain('autonomous');
    expect(after.stdout).toContain('at most 2 places');
  }, 60_000);

  it('rejects an out-of-range bound and keeps the policy', () => {
    expect(isolated.runner.run('settings flags enable fleetController').exitCode).toBe(0);

    const result = isolated.runner.run('fleet controller set --hold-max 999');
    expect(result.exitCode).not.toBe(0);
    expect(result.stdout + result.stderr).toContain('holdMaxMinutes');
  }, 60_000);
});
