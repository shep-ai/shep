/**
 * Column value helpers shared by the SQLite mappers: timestamps are stored as
 * epoch milliseconds and absent optional fields as NULL.
 */

/** Epoch milliseconds for a timestamp column. */
export function millis(value: Date | string | number): number {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

/** Epoch milliseconds, or NULL for an unset timestamp. */
export function optionalMillis(value: Date | string | number | undefined): number | null {
  return value === undefined ? null : millis(value);
}

/** The timestamp of an epoch-milliseconds column, or null when it is NULL. */
export function optionalDate(value: number | null): Date | null {
  return value === null ? null : new Date(value);
}

/** Only the non-null entries of `fields`, so optional properties stay absent. */
export { defined } from '../../../../domain/shared/defined.js';

/** A string array as JSON text, or NULL when it is unset. */
export function optionalJsonArray(value: readonly string[] | undefined): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

/**
 * The string array of a JSON text column, or null when it is NULL or does not
 * hold an array of strings — a damaged cell reads as unset, never as a throw.
 */
export function stringArrayFromJson(value: string | null): string[] | null {
  if (value === null) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')
      ? parsed
      : null;
  } catch {
    return null;
  }
}
