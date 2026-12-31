import { describe, it, expect } from 'vitest';
import { ROOT_PATH, safeReturnPath } from '@/domain/shared/sso-return-path.js';

describe('safeReturnPath', () => {
  it.each(['/', '/features', '/feature/abc?tab=plan', '/a/b#frag', '/settings?x=%2F'])(
    'keeps the same-origin path %s',
    (path) => {
      expect(safeReturnPath(path)).toBe(path);
    }
  );

  it.each([
    ['protocol-relative', '//evil.example'],
    ['backslash', '/\\evil.example'],
    ['encoded slash', '/%2F%2Fevil.example'],
    ['encoded backslash', '/%5Cevil.example'],
    ['absolute URL', 'https://evil.example/'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['relative path', 'features'],
    ['leading whitespace', ' /features'],
    ['control character', '/\tevil'],
    ['empty', ''],
    ['malformed encoding', '/%E0%A4%A'],
  ])('rejects %s', (_name, path) => {
    expect(safeReturnPath(path)).toBe(ROOT_PATH);
  });

  it('rejects null and undefined', () => {
    expect(safeReturnPath(null)).toBe(ROOT_PATH);
    expect(safeReturnPath(undefined)).toBe(ROOT_PATH);
  });
});
