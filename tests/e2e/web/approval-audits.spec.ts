/**
 * E2E: the /audits page (spec 154).
 *
 * Seeds one audited approval the auditor disagreed with, turns the
 * approvalAudit flag on, opens it, checks findings and the proposal render as
 * text, dismisses it, and checks the row, the SQLite record and the rest of
 * the page (summary card, filters) after the interaction. With the flag off
 * the sidebar has no entry for the page.
 */

import { test, expect } from '@playwright/test';
import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { openShepDb } from './helpers/collaboration-flag';
import { enableFeatureFlag } from './helpers/feature-flag-toggle';

function seed(db: Database.Database): string {
  const id = `e2e${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO approval_audits
       (id, feature_id, agent_run_id, gate, mechanism, scope_type, approved_at, sampled,
        always_audit, status, verdict, severity, findings, proposal_kind, proposal_rule_id,
        independence, evidence_source, holds_merge, resolution, audited_at, created_at, updated_at)
     VALUES (?, ?, 'run-e2e', 'merge', 'guardrail_auto_approve', 'global', ?, 1, 1, 'completed',
             'disagree', 'high', ?, 'require_ci_pass', 'merge-small', 'fresh_context',
             'checkpoint', 1, 'open', ?, ?, ?)`
  ).run(
    id,
    `feat-${id}`,
    now,
    JSON.stringify(['<b>touches auth without tests</b>']),
    now,
    now,
    now
  );
  return id;
}

function resolution(db: Database.Database, id: string) {
  return db.prepare('SELECT resolution, holds_merge FROM approval_audits WHERE id = ?').get(id) as {
    resolution: string;
    holds_merge: number;
  };
}

test.describe('Approval audits page (spec 154)', () => {
  let db: Database.Database;
  const seeded: string[] = [];

  test.beforeAll(() => {
    db = openShepDb();
  });

  test.afterAll(() => {
    for (const id of seeded) db.prepare('DELETE FROM approval_audits WHERE id = ?').run(id);
    db.close();
  });

  test('lists a disagreement, opens it and dismisses it', async ({ page }) => {
    const id = seed(db);
    seeded.push(id);
    const restoreFlag = await enableFeatureFlag(page, 'approvalAudit');
    try {
      await page.goto('/audits');
      await expect(page.getByTestId('audit-summary-card')).toBeVisible();
      const row = page.getByTestId(`audit-row-${id.slice(0, 8)}`);
      await expect(row).toContainText('Disagrees');
      await row.click();
      const sheet = page.getByTestId('audit-detail-sheet');
      await expect(sheet.getByTestId('audit-findings')).toContainText(
        '<b>touches auth without tests</b>'
      );
      await expect(sheet.getByTestId('audit-proposal')).toContainText('require passing CI');
      await sheet.getByTestId('audit-action-dismiss').click();
      await expect(row).toContainText('Dismissed');
      await expect(page.getByTestId('audit-summary-card')).toBeVisible();
      await expect(page.getByTestId('audits-filter-disagreements')).toBeVisible();
      expect(resolution(db, id)).toEqual({ resolution: 'dismissed', holds_merge: 0 });
    } finally {
      await restoreFlag();
    }
  });

  test('has no sidebar entry while the flag is off', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('a[href="/audits"]')).toHaveCount(0);
  });
});
