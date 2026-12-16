/**
 * The fleet controller's authority ends at its own records and the retry path
 * (spec 155). It must never resume a pause, change settings or limits, or
 * approve or reject a gate — those stay a person's decisions. This test reads
 * the controller's source so a later edit that reaches for one of those
 * levers fails here, before review.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const CONTROLLER_DIR = join(
  __dirname,
  '../../../../../../packages/core/src/application/use-cases/fleet/controller'
);

const FORBIDDEN_IMPORTS = [
  /set-fleet-queue-pause/,
  /approve-agent-run/,
  /reject-agent-run/,
  /batch-approve-features/,
  /evaluate-gate-guardrails/,
  /update-settings/,
  /settings\/.*\.use-case/,
  /evaluate-fleet-breaker/,
];

const FORBIDDEN_CALLS = [
  // No settings writes: limits, pauses and acknowledgements belong to people.
  /\bsettings\.(update|initialize|recordBreakerTrip)\s*\(/,
  /\bqueuePause\b/,
  // No agent-run state changes: approving or stopping a run is not the controller's.
  /\bupdateStatus\s*\(/,
  /\bclaimSlot\s*\(/,
];

function sources(): { file: string; text: string }[] {
  return readdirSync(CONTROLLER_DIR)
    .filter((f) => f.endsWith('.ts'))
    .map((file) => ({ file, text: readFileSync(join(CONTROLLER_DIR, file), 'utf-8') }));
}

describe('fleet controller authority (spec 155)', () => {
  it('finds the controller sources', () => {
    expect(sources().length).toBeGreaterThanOrEqual(6);
  });

  it.each(sources())(
    '$file imports nothing that pauses, resumes, changes limits or approves',
    ({ text }) => {
      const imports = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
      for (const pattern of FORBIDDEN_IMPORTS) {
        expect(imports.filter((path) => pattern.test(path))).toEqual([]);
      }
    }
  );

  it.each(sources())('$file makes no settings write or run state change', ({ text }) => {
    for (const pattern of FORBIDDEN_CALLS) {
      expect(text).not.toMatch(pattern);
    }
  });
});
