/**
 * E2E: decide a regressed learned harness from the Learning page (spec 153,
 * task-12).
 *
 * Seeds, per test, a repository whose adopted version did worse than the
 * version before it over the minimum sample of runs, turns the selfLearning
 * flag on, then drives one decision:
 *   - Keep records who kept it and the Keep action goes away;
 *   - Roll back restores the previous version.
 * Each step is checked in the page and in the SQLite rows.
 */

import { test, expect } from '@playwright/test';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { openShepDb } from './helpers/collaboration-flag';
import { enableFeatureFlag } from './helpers/feature-flag-toggle';

/** The default regressionMinSample: runs each side needs before a verdict. */
const MIN_SAMPLE = 5;

interface Seeded {
  repo: string;
  parentId: string;
  childId: string;
}

function seed(db: Database.Database): Seeded {
  const run = randomUUID().slice(0, 8);
  const repo = `/e2e/regression-${run}`;
  const parentId = `e2p${run}-parent`;
  const childId = `e2r${run}-regressed`;
  const components = JSON.stringify([
    { kind: 'guardrails', path: 'guardrails.md', content: 'Run the tests.', sha256: 'g' },
  ]);
  const insert = db.prepare(
    `INSERT INTO learned_harness_versions
       (id, scope, repository_path, parent_version_id, status, origin, components,
        adopted_by, created_at, updated_at)
     VALUES (?, 'Project', ?, ?, ?, 'reflect', ?, ?, ?, ?)`
  );
  const now = Date.now();
  insert.run(parentId, repo, null, 'superseded', components, null, now - 2000, now - 2000);
  insert.run(childId, repo, parentId, 'adopted', components, 'user:web', now - 1000, now - 1000);
  const outcome = db.prepare(
    `INSERT INTO learned_harness_outcomes
       (id, version_id, feature_id, ci_fix_attempts, gate_rejections, validation_repairs,
        num_turns, cost_usd, merged, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, 0, 0, 0, 1, ?, ?)`
  );
  for (let i = 0; i < MIN_SAMPLE; i += 1) {
    outcome.run(`${parentId}-${i}`, parentId, `fp-${run}-${i}`, 0, now, now);
    outcome.run(`${childId}-${i}`, childId, `fc-${run}-${i}`, 3, now, now);
  }
  return { repo, parentId, childId };
}

function row(db: Database.Database, id: string) {
  return db
    .prepare('SELECT status, regression_kept_by FROM learned_harness_versions WHERE id = ?')
    .get(id) as { status: string; regression_kept_by: string | null };
}

test.describe('Learning page — regression (spec 153)', () => {
  let db: Database.Database;
  const seeded: Seeded[] = [];

  test.beforeAll(() => {
    db = openShepDb();
  });

  test.afterAll(() => {
    for (const { repo, parentId, childId } of seeded) {
      db.prepare('DELETE FROM learned_harness_outcomes WHERE version_id IN (?, ?)').run(
        parentId,
        childId
      );
      db.prepare('DELETE FROM learned_harness_versions WHERE repository_path = ?').run(repo);
    }
    db.close();
  });

  test('keeps a regressed version', async ({ page }) => {
    const s = seed(db);
    seeded.push(s);
    const restoreFlag = await enableFeatureFlag(page, 'selfLearning');
    try {
      await page.goto(`/learning?repo=${encodeURIComponent(s.repo)}`);
      await expect(page.getByTestId('version-regressed')).toBeVisible();
      await page.getByTestId('learning-keep').click();
      await expect(page.getByTestId('version-kept')).toBeVisible();
      await expect(page.getByTestId('learning-keep')).toHaveCount(0);
      expect(row(db, s.childId)).toEqual({ status: 'adopted', regression_kept_by: 'user:web' });
    } finally {
      await restoreFlag();
    }
  });

  test('rolls a regressed version back', async ({ page }) => {
    const s = seed(db);
    seeded.push(s);
    const restoreFlag = await enableFeatureFlag(page, 'selfLearning');
    try {
      await page.goto(`/learning?repo=${encodeURIComponent(s.repo)}`);
      await expect(page.getByTestId('learning-keep')).toBeVisible();
      await page.getByTestId('learning-rollback').click();
      await page.getByTestId('learning-rollback-confirm').click();
      await expect(page.getByTestId('learning-current')).toContainText(s.parentId.slice(0, 8));
      expect(row(db, s.childId).status).toBe('rolled-back');
      expect(row(db, s.parentId).status).toBe('adopted');
    } finally {
      await restoreFlag();
    }
  });
});
