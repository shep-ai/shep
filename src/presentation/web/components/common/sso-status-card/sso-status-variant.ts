/**
 * Which /auth status page the card shows (spec 156).
 *
 * Kept out of the 'use client' card module on purpose: the /auth pages are
 * server components, and a server component that imports a value from a
 * client module receives a client reference instead of the value, so
 * `SsoStatusVariant.Denied` would not be 'denied' there.
 */
export const SsoStatusVariant = {
  /** Signed in at the provider, but not in the required group. */
  Denied: 'denied',
  /** The sign-in could not be completed. */
  Error: 'error',
} as const;

export type SsoStatusVariant = (typeof SsoStatusVariant)[keyof typeof SsoStatusVariant];
