/**
 * Owner-only secret files in SHEP_HOME (the install token, the session key).
 *
 * Writes go to a temporary file in the same directory and are then moved into
 * place, so a reader never sees a half-written secret. Dependency-free (Node
 * built-ins only) because the proxy and the upgrade listener import it.
 */

import { randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

/** Owner read/write only — these files are equivalent to shell access. */
export const OWNER_ONLY_FILE_MODE = 0o600;

/** Owner-only directory mode, matching `ensureShepDirectory()`. */
const OWNER_ONLY_DIR_MODE = 0o700;

/** Random suffix length for the temporary file, in bytes. */
const TEMP_SUFFIX_BYTES = 6;

const ALREADY_EXISTS = 'EEXIST';

function writeTemp(path: string, contents: string): string {
  const dir = dirname(path);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: OWNER_ONLY_DIR_MODE });

  const temp = join(dir, `.${randomBytes(TEMP_SUFFIX_BYTES).toString('hex')}.tmp`);
  writeFileSync(temp, contents, { mode: OWNER_ONLY_FILE_MODE });
  // `mode` is only honoured on creation and is subject to the umask; chmod
  // makes the guarantee unconditional. Filesystems without POSIX modes
  // (Windows, some network mounts) rely on the owner-only directory.
  try {
    chmodSync(temp, OWNER_ONLY_FILE_MODE);
  } catch {
    // See above.
  }
  return temp;
}

/** Write `contents` to `path`, replacing any existing file atomically. */
export function writeOwnerOnlyFile(path: string, contents: string): void {
  const temp = writeTemp(path, contents);
  try {
    renameSync(temp, path);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

/**
 * Create `path` with `contents` only if it does not exist yet.
 *
 * @returns false when another process created it first (its content wins).
 */
export function createOwnerOnlyFile(path: string, contents: string): boolean {
  const temp = writeTemp(path, contents);
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === ALREADY_EXISTS) return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}
