/**
 * "5m ago"-style relative time for CLI output — one definition shared by the
 * session list, the workflow views and `shep fleet status`.
 */

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

export interface FormatAgoOptions {
  /** Clock override (tests). */
  now?: Date;
  /** How to render an age under one minute; seconds by default. */
  underAMinute?: 'seconds' | 'just now';
}

export function formatAgo(date: Date | string, options: FormatAgoOptions = {}): string {
  const then = date instanceof Date ? date : new Date(date);
  const now = options.now ?? new Date();
  const seconds = Math.floor((now.getTime() - then.getTime()) / MS_PER_SECOND);
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const days = Math.floor(hours / HOURS_PER_DAY);

  if (days > 0) return `${days}d ago`;
  if (hours > 0) return `${hours}h ago`;
  if (minutes > 0) return `${minutes}m ago`;
  return options.underAMinute === 'just now' ? 'just now' : `${seconds}s ago`;
}
