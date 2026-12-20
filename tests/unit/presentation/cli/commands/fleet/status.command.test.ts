/**
 * `shep fleet status` — the recorded breaker trip block (spec 152).
 */

import { describe, it, expect } from 'vitest';
import { formatBreakerTripLines } from '../../../../../../src/presentation/cli/commands/fleet/status.command.js';
import { FleetBreakerTrigger } from '@/domain/generated/output.js';

const NOW = new Date('2026-12-15T12:00:00.000Z');
// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '');

describe('formatBreakerTripLines', () => {
  it('shows when the breaker tripped and why', () => {
    const lines = formatBreakerTripLines(
      {
        trippedAt: '2026-12-15T11:55:00.000Z',
        reason: 'Consecutive failure threshold reached (4/4 runs failed in the last 15m)',
        trigger: FleetBreakerTrigger.ConsecutiveFailures,
      },
      NOW
    ).map(plain);

    expect(lines.join('\n')).toContain('Tripped 5m ago');
    expect(lines.join('\n')).toContain('Consecutive failure threshold reached (4/4');
  });

  it('prints nothing without an open trip', () => {
    expect(formatBreakerTripLines(undefined, NOW)).toEqual([]);
  });
});
