/**
 * Spec Text Reader (output port) — spec 154.
 *
 * Reads a feature's specification text so an independent auditor can judge
 * an approval against what was asked for, without the application layer
 * touching the file system. Returns undefined when there is no readable spec.
 */

export interface ISpecTextReader {
  /** The spec text under `specPath`, at most `maxChars` characters. */
  read(specPath: string, maxChars: number): Promise<string | undefined>;
}
