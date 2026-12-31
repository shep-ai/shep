/**
 * Control-center request guard: Host and Origin checks (DNS-rebinding and CSRF
 * defence). Pure; see `request-guard.ts`.
 */

import { DEFAULT_HTTP_PORT, LOOPBACK_HOSTNAMES, type GuardPolicy } from './request-guard-constants';

/**
 * Parse `SHEP_ALLOWED_HOSTS` into a normalised list.
 */
export function parseAllowedHostsEnv(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

/** Split `host:port` / `[::1]:port` into its parts, lowercased. */
function splitHost(host: string): { hostname: string; port: number } {
  const normalised = host.trim().toLowerCase();

  if (normalised.startsWith('[')) {
    const close = normalised.indexOf(']');
    if (close > 0) {
      const hostname = normalised.slice(1, close);
      const rest = normalised.slice(close + 1);
      const port = rest.startsWith(':') ? Number(rest.slice(1)) : DEFAULT_HTTP_PORT;
      return { hostname, port };
    }
  }

  const colon = normalised.lastIndexOf(':');
  if (colon === -1) {
    return { hostname: normalised, port: DEFAULT_HTTP_PORT };
  }
  return { hostname: normalised.slice(0, colon), port: Number(normalised.slice(colon + 1)) };
}

/**
 * Accept only the loopback interface at the port this daemon serves, plus any
 * Host an operator explicitly allowed. Rejecting everything else is what
 * makes DNS rebinding useless: the attacker's name never appears here.
 */
export function isAllowedHost(host: string | null, policy: GuardPolicy): boolean {
  if (!host) return false;

  const normalised = host.trim().toLowerCase();
  if (policy.extraHosts.includes(normalised)) return true;

  const { hostname, port } = splitHost(normalised);
  if (policy.extraHosts.includes(hostname)) return true;
  if (!(LOOPBACK_HOSTNAMES as readonly string[]).includes(hostname)) return false;
  if (policy.port !== null && port !== policy.port) return false;

  return true;
}

/** Build the set of origins the browser is allowed to speak from. */
export function allowedOrigins(policy: GuardPolicy): string[] {
  const origins: string[] = [];

  for (const hostname of LOOPBACK_HOSTNAMES) {
    const authority = hostname === '::1' ? '[::1]' : hostname;
    const suffix = policy.port === null ? '' : `:${policy.port}`;
    origins.push(`http://${authority}${suffix}`);
  }

  for (const extra of policy.extraHosts) {
    origins.push(`http://${extra}`, `https://${extra}`);
  }

  return origins;
}

export function isAllowedOrigin(origin: string | null, policy: GuardPolicy): boolean {
  if (!origin) return false;
  const normalised = origin.trim().toLowerCase();
  if (normalised === 'null') return false;
  return allowedOrigins(policy).includes(normalised);
}

/** Derive an origin from a Referer for browsers that omit Origin. */
export function originFromReferer(referer: string | null): string | null {
  if (!referer) return null;
  try {
    return new URL(referer).origin;
  } catch {
    return null;
  }
}
