/**
 * Sealed single sign-on cookies (spec 156).
 *
 * Two cookies, both AES-256-GCM sealed under one per-install key:
 *
 *  - the session cookie: who signed in and until when (absolute expiry);
 *  - the flow cookie: state, nonce, PKCE verifier and return path of one
 *    sign-in attempt, valid for FLOW_TTL_SECONDS and scoped to the callback.
 *
 * The purpose is bound as additional authenticated data, so a flow cookie can
 * never be presented as a session. Format: `v1.<iv>.<ciphertext>.<tag>`
 * (base64url segments).
 *
 * The key lives in SHEP_HOME/web-session-key (0600). Shep has one identity per
 * install, so signing out rotates the key and ends every browser's session.
 * The proxy, the route handlers and the WebSocket upgrade listener are
 * separate module instances; the key cache is keyed by the file's identity
 * (inode, mtime, size) so a rotation by one is seen by all on the next call.
 *
 * Dependency-free (Node built-ins and domain/shared only), like the install
 * token, because the proxy imports it outside the DI container.
 */

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { WebSsoIdentity } from '../../../application/ports/output/services/web-session-sealer.interface';
import type { WebSsoFlow } from '../../../application/ports/output/services/web-sso-provider.interface';
import { WEB_SESSION_KEY_FILENAME } from '../../../domain/shared/web-auth-token';
import { getShepHomeDir } from '../filesystem/shep-directory.service';
import { createOwnerOnlyFile, writeOwnerOnlyFile } from './owner-only-file';
import { SSO_CALLBACK_PATH } from './sso-config';

/** How long a sign-in attempt may take, from redirect to callback. */
export const FLOW_TTL_SECONDS = 600;

const MILLISECONDS_PER_SECOND = 1000;

/** Epoch seconds, the unit every sealed payload's times use. */
export function epochSeconds(milliseconds: number = Date.now()): number {
  return Math.floor(milliseconds / MILLISECONDS_PER_SECOND);
}

const SEAL_VERSION = 'v1';
const SEGMENT_SEPARATOR = '.';
const SEGMENT_COUNT = 4;
const CIPHER = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_PATTERN = /^[0-9a-f]{64}$/;
const ENCODING = 'base64url';

const SESSION_COOKIE_BASE = 'shep_sso';
const FLOW_COOKIE_BASE = 'shep_sso_flow';
/** Requires Secure, Path=/ and no Domain: the cookie is pinned to this origin. */
const HOST_PREFIX = '__Host-';
/** Requires Secure; allowed with a narrower Path (the flow cookie's). */
const SECURE_PREFIX = '__Secure-';
const ROOT_PATH = '/';
const SAME_SITE_LAX = 'lax';

/** What a sealed payload is for; bound into the ciphertext's authentication. */
const Purpose = { Session: 'session', Flow: 'flow' } as const;
type Purpose = (typeof Purpose)[keyof typeof Purpose];

/** Who signed in. */
export type SsoIdentity = WebSsoIdentity;

/** An open session. Times are epoch seconds. */
export interface SsoSession extends SsoIdentity {
  issuedAt: number;
  expiresAt: number;
}

/** One sign-in attempt, kept between the redirect and the callback. */
export type SsoFlow = WebSsoFlow;

/** Cookie options in the shape both Next.js and `cookie` serialisers accept. */
export interface SsoCookieOptions {
  httpOnly: true;
  sameSite: typeof SAME_SITE_LAX;
  secure: boolean;
  path: string;
  maxAge: number;
}

interface KeyCache {
  path: string;
  identity: string;
  key: Buffer;
}

let keyCache: KeyCache | null = null;

/** Absolute path of the session key file. */
export function getWebSessionKeyPath(): string {
  return join(getShepHomeDir(), WEB_SESSION_KEY_FILENAME);
}

function fileIdentity(path: string): string | null {
  try {
    const stats = statSync(path);
    return `${stats.ino}:${stats.mtimeMs}:${stats.size}`;
  } catch {
    return null;
  }
}

function readKey(path: string): Buffer | null {
  try {
    const hex = readFileSync(path, 'utf8').trim();
    return KEY_PATTERN.test(hex) ? Buffer.from(hex, 'hex') : null;
  } catch {
    return null;
  }
}

function newKeyContents(): string {
  return `${randomBytes(KEY_BYTES).toString('hex')}\n`;
}

/**
 * The current key, created on first use. A missing, empty or malformed file
 * is replaced, so a truncated write can never leave a guessable key.
 */
function currentKey(): Buffer {
  const path = getWebSessionKeyPath();
  const identity = fileIdentity(path);
  if (keyCache?.path === path && identity !== null && keyCache.identity === identity) {
    return keyCache.key;
  }

  let key = identity === null ? null : readKey(path);
  if (key === null) {
    if (identity === null) createOwnerOnlyFile(path, newKeyContents());
    else writeOwnerOnlyFile(path, newKeyContents());
    key = readKey(path);
    if (key === null) throw new Error('The web session key could not be created.');
  }

  keyCache = { path, identity: fileIdentity(path) ?? '', key };
  return key;
}

/** Replace the key: every session and flow sealed before is no longer valid. */
export function rotateSessionKey(): void {
  writeOwnerOnlyFile(getWebSessionKeyPath(), newKeyContents());
  keyCache = null;
}

function seal(purpose: Purpose, payload: object): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, currentKey(), iv);
  cipher.setAAD(Buffer.from(purpose));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return [
    SEAL_VERSION,
    iv.toString(ENCODING),
    ciphertext.toString(ENCODING),
    cipher.getAuthTag().toString(ENCODING),
  ].join(SEGMENT_SEPARATOR);
}

function open(purpose: Purpose, sealed: string | null | undefined): unknown {
  if (!sealed) return null;
  const segments = sealed.split(SEGMENT_SEPARATOR);
  if (segments.length !== SEGMENT_COUNT || segments[0] !== SEAL_VERSION) return null;

  const [, ivText, ciphertextText, tagText] = segments;
  const iv = Buffer.from(ivText, ENCODING);
  const tag = Buffer.from(tagText, ENCODING);
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null;

  try {
    const decipher = createDecipheriv(CIPHER, currentKey(), iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(purpose));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(Buffer.from(ciphertextText, ENCODING)),
      decipher.final(),
    ]);
    return JSON.parse(plain.toString('utf8')) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Seal a session for `identity`, valid for `ttlSeconds` from `nowSeconds`. */
export function sealSession(identity: SsoIdentity, ttlSeconds: number, nowSeconds: number): string {
  return seal(Purpose.Session, {
    sub: identity.subject,
    name: identity.name,
    iat: nowSeconds,
    exp: nowSeconds + ttlSeconds,
  });
}

/** Open a session cookie; null when absent, forged, sealed under an old key or expired. */
export function openSession(
  sealed: string | null | undefined,
  nowSeconds: number
): SsoSession | null {
  const payload = open(Purpose.Session, sealed);
  if (
    !isRecord(payload) ||
    !isString(payload.sub) ||
    !isString(payload.name) ||
    !isNumber(payload.iat) ||
    !isNumber(payload.exp) ||
    nowSeconds >= payload.exp
  ) {
    return null;
  }
  return {
    subject: payload.sub,
    name: payload.name,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
  };
}

/** Seal one sign-in attempt, valid for FLOW_TTL_SECONDS. */
export function sealFlow(flow: SsoFlow, nowSeconds: number): string {
  return seal(Purpose.Flow, { ...flow, exp: nowSeconds + FLOW_TTL_SECONDS });
}

/** Open a flow cookie; null when absent, forged or expired. */
export function openFlow(sealed: string | null | undefined, nowSeconds: number): SsoFlow | null {
  const payload = open(Purpose.Flow, sealed);
  if (
    !isRecord(payload) ||
    !isString(payload.state) ||
    !isString(payload.nonce) ||
    !isString(payload.codeVerifier) ||
    !isString(payload.returnTo) ||
    !isNumber(payload.exp) ||
    nowSeconds >= payload.exp
  ) {
    return null;
  }
  return {
    state: payload.state,
    nonce: payload.nonce,
    codeVerifier: payload.codeVerifier,
    returnTo: payload.returnTo,
  };
}

/** Name of the session cookie; `__Host-` on https pins it to this exact origin. */
export function sessionCookieName(secure: boolean): string {
  return secure ? `${HOST_PREFIX}${SESSION_COOKIE_BASE}` : SESSION_COOKIE_BASE;
}

/** Name of the flow cookie; `__Secure-` because `__Host-` forbids its narrow Path. */
export function flowCookieName(secure: boolean): string {
  return secure ? `${SECURE_PREFIX}${FLOW_COOKIE_BASE}` : FLOW_COOKIE_BASE;
}

/**
 * Session cookie options. SameSite=Lax, not Strict: the cookie is set on the
 * callback, a cross-site navigation from the provider, and a Strict cookie is
 * withheld from the redirect that follows (a sign-in loop). CSRF protection is
 * the request guard's Origin and Sec-Fetch-Site checks, not SameSite.
 */
export function sessionCookieOptions(secure: boolean, maxAgeSeconds: number): SsoCookieOptions {
  return {
    httpOnly: true,
    sameSite: SAME_SITE_LAX,
    secure,
    path: ROOT_PATH,
    maxAge: maxAgeSeconds,
  };
}

/** Flow cookie options: sent only to the callback, for one sign-in attempt. */
export function flowCookieOptions(secure: boolean): SsoCookieOptions {
  return {
    httpOnly: true,
    sameSite: SAME_SITE_LAX,
    secure,
    path: SSO_CALLBACK_PATH,
    maxAge: FLOW_TTL_SECONDS,
  };
}
