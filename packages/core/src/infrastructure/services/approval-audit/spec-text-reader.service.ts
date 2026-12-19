/**
 * Reads `spec.yaml` from a feature's spec directory (spec 154). Any error —
 * a missing directory or file, a permission problem — reads as "no spec".
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ISpecTextReader } from '../../../application/ports/output/services/spec-text-reader.interface.js';

const SPEC_FILE = 'spec.yaml';

export class SpecTextReaderService implements ISpecTextReader {
  async read(specPath: string, maxChars: number): Promise<string | undefined> {
    try {
      const text = await readFile(join(specPath, SPEC_FILE), 'utf-8');
      return text.slice(0, maxChars);
    } catch {
      return undefined;
    }
  }
}
