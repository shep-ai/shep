/**
 * IWebSessionSealer over the AES-256-GCM sealing in `sso-session.ts`
 * (spec 156). The key lives in `~/.shep/web-session-key`; the clock is
 * injected so expiry is testable without fake timers.
 */

import type { IClock } from '../../../application/ports/output/services/clock.interface.js';
import type {
  IWebSessionSealer,
  OpenedWebSession,
  WebSsoIdentity,
} from '../../../application/ports/output/services/web-session-sealer.interface.js';
import type { WebSsoFlow } from '../../../application/ports/output/services/web-sso-provider.interface.js';
import {
  FLOW_TTL_SECONDS,
  epochSeconds,
  openFlow,
  openSession,
  rotateSessionKey,
  sealFlow,
  sealSession,
} from './sso-session.js';

export class SealedWebSessionAdapter implements IWebSessionSealer {
  constructor(private readonly clock: IClock) {}

  sealSession(identity: WebSsoIdentity, ttlSeconds: number): string {
    return sealSession(identity, ttlSeconds, this.now());
  }

  openSession(sealed: string | null): OpenedWebSession | null {
    const session = openSession(sealed, this.now());
    if (!session) return null;
    return { subject: session.subject, name: session.name, expiresAt: session.expiresAt };
  }

  sealFlow(flow: WebSsoFlow): string {
    return sealFlow(flow, this.now());
  }

  openFlow(sealed: string | null): WebSsoFlow | null {
    return openFlow(sealed, this.now());
  }

  flowTtlSeconds(): number {
    return FLOW_TTL_SECONDS;
  }

  rotateKey(): void {
    rotateSessionKey();
  }

  private now(): number {
    return epochSeconds(this.clock.now().getTime());
  }
}
