import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { SpecTextReaderService } from '@/infrastructure/services/approval-audit/spec-text-reader.service.js';

describe('SpecTextReaderService', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shep-spec-reader-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads spec.yaml up to the cap', async () => {
    writeFileSync(join(dir, 'spec.yaml'), 'name: login\nsummary: long');
    expect(await new SpecTextReaderService().read(dir, 11)).toBe('name: login');
  });

  it('reads a missing spec as undefined', async () => {
    expect(await new SpecTextReaderService().read(join(dir, 'none'), 100)).toBeUndefined();
  });
});
