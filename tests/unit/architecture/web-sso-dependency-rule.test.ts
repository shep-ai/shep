/**
 * Architecture guard for web single sign-on (spec 156): openid-client is an
 * infrastructure detail behind IWebSsoProvider, so exactly one module — the
 * adapter — may import it. Everything else goes through the port.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(import.meta.dirname, '../../..');
const SCANNED = ['packages/core/src', 'src'].map((dir) => join(ROOT, dir));
const SKIPPED_DIRS = new Set(['node_modules', '.next', 'dist']);
const SOURCE_FILE = /\.(ts|tsx|mts|cts)$/;
const OPENID_CLIENT_IMPORT = /from\s+['"]openid-client['"]|import\(\s*['"]openid-client['"]\s*\)/;
const ADAPTER = 'packages/core/src/infrastructure/services/web-auth/openid-client-sso-provider.ts';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (SKIPPED_DIRS.has(name)) return [];
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return SOURCE_FILE.test(name) ? [full] : [];
  });
}

describe('web SSO dependency rule', () => {
  it('only the openid-client adapter imports openid-client', () => {
    const importers = SCANNED.flatMap(sourceFiles)
      .filter((file) => OPENID_CLIENT_IMPORT.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file).replace(/\\/g, '/'));

    expect(importers).toEqual([ADAPTER]);
  });
});
