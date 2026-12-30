/**
 * sso-session (spec 156): the sealed session and flow cookies and the
 * per-install key they are sealed under.
 *
 * The proxy, the route handlers and the WebSocket upgrade listener are separate
 * module instances, so a key rotation by one must be seen by the others on the
 * next request — that is what "sign out" means for a single-user install.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEB_SESSION_KEY_FILENAME } from '@/domain/shared/web-auth-token.js';
import * as sessionModule from '@/infrastructure/services/web-auth/sso-session.js';

const {
  FLOW_TTL_SECONDS,
  flowCookieName,
  flowCookieOptions,
  getWebSessionKeyPath,
  openFlow,
  openSession,
  rotateSessionKey,
  sealFlow,
  sealSession,
  sessionCookieName,
  sessionCookieOptions,
} = sessionModule;

const NOW = 1_800_000_000;
const TTL = 3600;
const IDENTITY = { subject: 'user-123', name: 'Ada Lovelace' };
const FLOW = { state: 's', nonce: 'n', codeVerifier: 'v', returnTo: '/features' };

const IS_WINDOWS = process.platform === 'win32';
const OWNER_ONLY = 0o600;
const PERMISSION_BITS = 0o777;

/** Flip one character of one dot-separated segment. */
function tamper(sealed: string, segment: number): string {
  const parts = sealed.split('.');
  const target = parts[segment];
  const flipped = target[0] === 'A' ? 'B' : 'A';
  parts[segment] = flipped + target.slice(1);
  return parts.join('.');
}

describe('sso-session', () => {
  let shepHome: string;
  let previousShepHome: string | undefined;

  beforeEach(() => {
    previousShepHome = process.env.SHEP_HOME;
    shepHome = mkdtempSync(join(tmpdir(), 'shep-sso-session-'));
    process.env.SHEP_HOME = shepHome;
  });

  afterEach(() => {
    if (previousShepHome === undefined) delete process.env.SHEP_HOME;
    else process.env.SHEP_HOME = previousShepHome;
    rmSync(shepHome, { recursive: true, force: true });
  });

  describe('sessions', () => {
    it('round-trips the identity with an absolute expiry', () => {
      const sealed = sealSession(IDENTITY, TTL, NOW);
      expect(openSession(sealed, NOW + 10)).toEqual({
        subject: IDENTITY.subject,
        name: IDENTITY.name,
        issuedAt: NOW,
        expiresAt: NOW + TTL,
      });
    });

    it('does not reveal the identity in the cookie value', () => {
      const sealed = sealSession(IDENTITY, TTL, NOW);
      expect(sealed).not.toContain('Ada');
      expect(Buffer.from(sealed, 'base64url').toString('latin1')).not.toContain('Ada');
    });

    it('expires at the absolute expiry', () => {
      const sealed = sealSession(IDENTITY, TTL, NOW);
      expect(openSession(sealed, NOW + TTL - 1)).not.toBeNull();
      expect(openSession(sealed, NOW + TTL)).toBeNull();
    });

    it.each([
      ['the version', 0],
      ['the IV', 1],
      ['the ciphertext', 2],
      ['the tag', 3],
    ])('rejects a cookie with a tampered %s', (_name, segment) => {
      const sealed = sealSession(IDENTITY, TTL, NOW);
      expect(openSession(tamper(sealed, segment), NOW)).toBeNull();
    });

    it.each([null, undefined, '', 'garbage', 'v1.a.b', 'v1....', 'v2.a.b.c'])(
      'rejects the malformed value %s',
      (value) => {
        expect(openSession(value, NOW)).toBeNull();
      }
    );

    it('rejects a flow cookie presented as a session (purpose is bound)', () => {
      const flow = sealFlow(FLOW, NOW);
      expect(openSession(flow, NOW)).toBeNull();
    });
  });

  describe('flows', () => {
    it('round-trips the flow and expires after FLOW_TTL_SECONDS', () => {
      const sealed = sealFlow(FLOW, NOW);
      expect(openFlow(sealed, NOW + FLOW_TTL_SECONDS - 1)).toEqual(FLOW);
      expect(openFlow(sealed, NOW + FLOW_TTL_SECONDS)).toBeNull();
    });

    it('rejects a session cookie presented as a flow', () => {
      expect(openFlow(sealSession(IDENTITY, TTL, NOW), NOW)).toBeNull();
    });
  });

  describe('the key file', () => {
    it('is created in SHEP_HOME on first use', () => {
      sealSession(IDENTITY, TTL, NOW);
      expect(getWebSessionKeyPath()).toBe(join(shepHome, WEB_SESSION_KEY_FILENAME));
      expect(readFileSync(getWebSessionKeyPath(), 'utf8').trim()).toMatch(/^[0-9a-f]{64}$/);
    });

    it.skipIf(IS_WINDOWS)('is owner-only', () => {
      sealSession(IDENTITY, TTL, NOW);
      expect(statSync(getWebSessionKeyPath()).mode & PERMISSION_BITS).toBe(OWNER_ONLY);
    });

    it('replaces an empty or malformed key file instead of sealing with it', () => {
      writeFileSync(join(shepHome, WEB_SESSION_KEY_FILENAME), '\n');
      const sealed = sealSession(IDENTITY, TTL, NOW);
      expect(readFileSync(getWebSessionKeyPath(), 'utf8').trim()).toMatch(/^[0-9a-f]{64}$/);
      expect(openSession(sealed, NOW)).not.toBeNull();
    });

    it('ends every session when rotated', () => {
      const before = sealSession(IDENTITY, TTL, NOW);
      rotateSessionKey();
      expect(openSession(before, NOW)).toBeNull();
      expect(openSession(sealSession(IDENTITY, TTL, NOW), NOW)).not.toBeNull();
    });

    it('lets a separate module instance see a rotation on its next call', async () => {
      const before = sealSession(IDENTITY, TTL, NOW);
      vi.resetModules();
      const other = await import('@/infrastructure/services/web-auth/sso-session.js');
      expect(other.openSession(before, NOW)).not.toBeNull();

      rotateSessionKey();
      expect(other.openSession(before, NOW)).toBeNull();
    });

    it('lets two module instances share one key', async () => {
      vi.resetModules();
      const other = await import('@/infrastructure/services/web-auth/sso-session.js');
      expect(openSession(other.sealSession(IDENTITY, TTL, NOW), NOW)).not.toBeNull();
    });

    it('follows a SHEP_HOME change', () => {
      const first = sealSession(IDENTITY, TTL, NOW);
      const secondHome = mkdtempSync(join(tmpdir(), 'shep-sso-session-2-'));
      process.env.SHEP_HOME = secondHome;
      try {
        expect(openSession(first, NOW)).toBeNull();
      } finally {
        process.env.SHEP_HOME = shepHome;
        rmSync(secondHome, { recursive: true, force: true });
      }
    });
  });

  describe('cookie names and options', () => {
    it('uses the __Host- prefix for the session cookie on https only', () => {
      expect(sessionCookieName(true)).toBe('__Host-shep_sso');
      expect(sessionCookieName(false)).toBe('shep_sso');
    });

    it('uses the __Secure- prefix for the path-scoped flow cookie on https', () => {
      expect(flowCookieName(true)).toBe('__Secure-shep_sso_flow');
      expect(flowCookieName(false)).toBe('shep_sso_flow');
    });

    it('scopes the session cookie to the whole origin, Lax, httpOnly', () => {
      expect(sessionCookieOptions(true, TTL)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: true,
        path: '/',
        maxAge: TTL,
      });
    });

    it('scopes the flow cookie to the callback for FLOW_TTL_SECONDS', () => {
      expect(flowCookieOptions(false)).toEqual({
        httpOnly: true,
        sameSite: 'lax',
        secure: false,
        path: '/api/auth/callback',
        maxAge: FLOW_TTL_SECONDS,
      });
    });
  });
});
