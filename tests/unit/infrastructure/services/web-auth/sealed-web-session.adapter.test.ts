/**
 * SealedWebSessionAdapter (spec 156): the port over sso-session.ts, on an
 * injected clock.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IClock } from '@/application/ports/output/services/clock.interface.js';
import { SealedWebSessionAdapter } from '@/infrastructure/services/web-auth/sealed-web-session.adapter.js';
import { FLOW_TTL_SECONDS } from '@/infrastructure/services/web-auth/sso-session.js';

const START_MS = 1_800_000_000_000;
const TTL_SECONDS = 60;
const IDENTITY = { subject: 'user-123', name: 'Ada' };
const FLOW = { state: 's', nonce: 'n', codeVerifier: 'v', returnTo: '/' };

describe('SealedWebSessionAdapter', () => {
  let shepHome: string;
  let previousShepHome: string | undefined;
  let nowMs: number;
  let sealer: SealedWebSessionAdapter;

  beforeEach(() => {
    previousShepHome = process.env.SHEP_HOME;
    shepHome = mkdtempSync(join(tmpdir(), 'shep-sealed-session-'));
    process.env.SHEP_HOME = shepHome;
    nowMs = START_MS;
    const clock: IClock = { now: () => new Date(nowMs) };
    sealer = new SealedWebSessionAdapter(clock);
  });

  afterEach(() => {
    if (previousShepHome === undefined) delete process.env.SHEP_HOME;
    else process.env.SHEP_HOME = previousShepHome;
    rmSync(shepHome, { recursive: true, force: true });
  });

  it('opens a session it sealed until the clock passes its lifetime', () => {
    const sealed = sealer.sealSession(IDENTITY, TTL_SECONDS);

    expect(sealer.openSession(sealed)).toEqual({
      ...IDENTITY,
      expiresAt: START_MS / 1000 + TTL_SECONDS,
    });
    nowMs += TTL_SECONDS * 1000;
    expect(sealer.openSession(sealed)).toBeNull();
  });

  it('round-trips a flow and reports its lifetime', () => {
    expect(sealer.openFlow(sealer.sealFlow(FLOW))).toEqual(FLOW);
    expect(sealer.flowTtlSeconds()).toBe(FLOW_TTL_SECONDS);
    expect(sealer.openFlow(null)).toBeNull();
  });

  it('ends every session when the key rotates', () => {
    const sealed = sealer.sealSession(IDENTITY, TTL_SECONDS);

    sealer.rotateKey();

    expect(sealer.openSession(sealed)).toBeNull();
  });
});
