/**
 * Where to send the browser after signing in (spec 156).
 *
 * The path the user asked for travels through the provider in a sealed flow
 * cookie and comes back as a redirect target, so it must never become an
 * open redirect: only a same-origin absolute path is kept, anything else
 * falls back to the root.
 */

/** Where a rejected return path sends the user. */
export const ROOT_PATH = '/';

/** A slash or backslash right after the leading slash makes a browser leave the origin. */
const LEAVES_ORIGIN = /^\/[/\\]/;

/** Control characters and whitespace a browser may strip before resolving the URL. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\u0000-\u0020\u007f]/;

function decodeOrNull(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

/**
 * Return `raw` when it is a safe same-origin path, otherwise `/`.
 *
 * The check runs on the raw value and on its decoded form, so `/%2F%2Fevil`
 * cannot slip through as `//evil` after a later decode.
 */
export function safeReturnPath(raw: string | null | undefined): string {
  if (!raw?.startsWith(ROOT_PATH)) return ROOT_PATH;

  const decoded = decodeOrNull(raw);
  if (decoded === null) return ROOT_PATH;

  for (const candidate of [raw, decoded]) {
    if (LEAVES_ORIGIN.test(candidate) || UNSAFE_CHARACTERS.test(candidate)) return ROOT_PATH;
  }
  return raw;
}
