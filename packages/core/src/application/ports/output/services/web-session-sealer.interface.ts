/**
 * Web Session Sealer Interface (spec 156)
 *
 * Output port for the browser-held state of single sign-on: the signed-in
 * session and the in-flight sign-in attempt, each sealed (encrypted and
 * authenticated) under a per-install key so the browser can neither read nor
 * forge them. Rotating the key ends every session at once.
 */

import type { WebSsoFlow } from './web-sso-provider.interface.js';

/** Who is signed in, as shown in the control center. */
export interface WebSsoIdentity {
  subject: string;
  name: string;
}

export interface OpenedWebSession extends WebSsoIdentity {
  /** Epoch seconds. */
  expiresAt: number;
}

export interface IWebSessionSealer {
  sealSession(identity: WebSsoIdentity, ttlSeconds: number): string;
  /** null for anything forged, tampered, expired or sealed under an old key. */
  openSession(sealed: string | null): OpenedWebSession | null;
  sealFlow(flow: WebSsoFlow): string;
  openFlow(sealed: string | null): WebSsoFlow | null;
  /** Seconds a sealed flow stays valid. */
  flowTtlSeconds(): number;
  /** Replace the key, invalidating every session and flow sealed so far. */
  rotateKey(): void;
}
