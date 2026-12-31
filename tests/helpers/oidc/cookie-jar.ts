/**
 * A cookie jar good enough for one origin in tests (spec 156): it stores
 * Set-Cookie headers, honours Path and Max-Age=0 / an expiry in the past
 * (deletion), and sends each cookie only to paths under its Path.
 */

const ROOT_PATH = '/';
const EPOCH = new Date(0);

interface StoredCookie {
  value: string;
  path: string;
}

function attribute(parts: string[], name: string): string | undefined {
  const prefix = `${name.toLowerCase()}=`;
  return parts.find((part) => part.toLowerCase().startsWith(prefix))?.slice(prefix.length);
}

function isDeletion(parts: string[]): boolean {
  if (attribute(parts, 'max-age') === '0') return true;
  const expires = attribute(parts, 'expires');
  return expires !== undefined && new Date(expires) <= EPOCH;
}

/** RFC 6265 path-match, simplified: the path itself or anything below it. */
function pathMatches(pathname: string, cookiePath: string): boolean {
  if (cookiePath === ROOT_PATH || pathname === cookiePath) return true;
  const prefix = cookiePath.endsWith(ROOT_PATH) ? cookiePath : `${cookiePath}${ROOT_PATH}`;
  return pathname.startsWith(prefix);
}

export class CookieJar {
  private readonly cookies = new Map<string, StoredCookie>();

  /** Apply every Set-Cookie header of a response. */
  store(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const parts = header.split(';').map((part) => part.trim());
      const [pair] = parts;
      const separator = pair.indexOf('=');
      if (separator <= 0) continue;
      const name = pair.slice(0, separator);
      if (isDeletion(parts)) {
        this.cookies.delete(name);
        continue;
      }
      this.cookies.set(name, {
        value: pair.slice(separator + 1),
        path: attribute(parts, 'path') ?? ROOT_PATH,
      });
    }
  }

  /** The Cookie header a browser would send to `pathname`. */
  header(pathname: string = ROOT_PATH): string {
    return [...this.cookies]
      .filter(([, cookie]) => pathMatches(pathname, cookie.path))
      .map(([name, cookie]) => `${name}=${cookie.value}`)
      .join('; ');
  }

  get(name: string): string | undefined {
    return this.cookies.get(name)?.value;
  }

  set(name: string, value: string, path: string = ROOT_PATH): void {
    this.cookies.set(name, { value, path });
  }
}
