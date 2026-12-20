import { describe, it, expect } from 'vitest';
import { formatAgo } from '../../../../../src/presentation/cli/ui/relative-time.js';

const NOW = new Date('2026-12-15T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);

describe('formatAgo', () => {
  it('renders days, hours and minutes', () => {
    expect(formatAgo(ago(2 * 86_400_000), { now: NOW })).toBe('2d ago');
    expect(formatAgo(ago(3 * 3_600_000), { now: NOW })).toBe('3h ago');
    expect(formatAgo(ago(5 * 60_000), { now: NOW })).toBe('5m ago');
  });

  it('renders under a minute as seconds by default', () => {
    expect(formatAgo(ago(12_000), { now: NOW })).toBe('12s ago');
  });

  it('can render under a minute as "just now"', () => {
    expect(formatAgo(ago(12_000), { now: NOW, underAMinute: 'just now' })).toBe('just now');
  });

  it('accepts ISO strings', () => {
    expect(formatAgo('2026-12-15T11:00:00.000Z', { now: NOW })).toBe('1h ago');
  });
});
