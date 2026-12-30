'use client';

/**
 * The signed-in single sign-on account (spec 156), read on the server by the
 * root layout. null means SSO is off, so nothing account-related renders.
 */

import { createContext, useContext, type ReactNode } from 'react';

export interface SsoAccount {
  /** Display name from the provider, if it sent one. */
  name: string | null;
}

const SsoAccountContext = createContext<SsoAccount | null>(null);

export function SsoAccountProvider({
  account,
  children,
}: {
  account: SsoAccount | null;
  children: ReactNode;
}) {
  return <SsoAccountContext.Provider value={account}>{children}</SsoAccountContext.Provider>;
}

export function useSsoAccount(): SsoAccount | null {
  return useContext(SsoAccountContext);
}
