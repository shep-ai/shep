## Status

- **Phase:** Planning
- **Updated:** 2026-12-29

## Findings That Shape the Design

- The proxy (today `middleware.ts`) and the WebSocket upgrade listener both call the pure
  `evaluateRequest` in `web-auth/request-guard.ts` with a policy from `readGuardPolicy()`. Both
  run outside the DI container, so the web-auth modules are dependency-free on purpose
  (`web-auth-token.service.ts` explains this).
- Today an unauthenticated page GET is allowed and its response sets `shep_session` to the raw
  install token. Off loopback that is full access for anyone; SSO mode must remove both the
  bootstrap and the cookie.
- Telemetry events and their property enums are TypeSpec (`tsp/common/enums/telemetry.tsp`,
  `TelemetryEventPropertyMap`), so the sign-in outcome needs `TelemetryEvent.WebSsoSignIn` and an
  `SsoSignInOutcome` enum (`Succeeded`, `DeniedGroup`, `Failed`). There is still no entity and
  no migration.
- Next.js is 16.4.6. `middleware.ts` is deprecated in favour of `proxy.ts`, which runs on Node and
  must not export `runtime`.

## Technology Decisions

### OIDC client library

**Options considered:**

1. openid-client 6 behind a port
2. Hand-rolled on jose
3. Auth.js / next-auth
4. oauth4webapi directly

**Decision:** openid-client 6.9.1, only inside the `IWebSsoProvider` adapter.

**Rationale:** It performs discovery, PKCE (S256), state, nonce and full ID token validation
(signature via JWKS, iss, aud, exp, nonce), so each security success criterion maps onto a checked
library call. Auth.js would bring a second session system that the request guard and the upgrade
path do not know about.

### Session state

**Options considered:**

1. Stateless AES-256-GCM sealed cookie, per-install key file, logout rotates the key
2. SQLite session table
3. iron-session
4. Signed (unencrypted) JWT

**Decision:** Option 1.

**Rationale:** No database inside the proxy, no new dependency, and complete revocation on
sign-out because the install has a single user. The key cache checks the file's mtime on each
request (one `statSync`) so the logout route, the proxy and the upgrade listener, which are
separate module instances, all see a rotation immediately.

### Flow state and cookies

**Decision:** A one-shot sealed `shep_sso_flow` cookie (Path `/api/auth/callback`, Lax, 10 min)
holds state, nonce, PKCE verifier and the return path. The session cookie is `__Host-shep_sso`
(Secure, Lax, httpOnly) on https, or `shep_sso` on a loopback http public URL. Lax, not
Strict, because the callback is a cross-site navigation and Strict cookies are withheld from the
redirect after it, causing a login loop. CSRF protection stays with the guard's Origin/Referer
and Sec-Fetch-Site checks.

### Where the code lives

| Piece | Layer | Notes |
| ----- | ----- | ----- |
| `sso-config.ts` | infrastructure/web-auth (pure) | `parseSsoConfig(env)` → Disabled / Enabled / Invalid |
| `sso-session.ts` | infrastructure/web-auth (node:crypto only) | seal, unseal, key file, rotate |
| `request-guard.ts` | infrastructure/web-auth (pure) | SSO mode: credentials, `redirect` decision, auth-route exemptions |
| `sso-group-admission.ts` | domain/shared (pure) | dot-path claim lookup, string or array, exact match |
| `IWebSsoProvider` | application/ports/output | begin, complete, end-session URL |
| `OpenIdClientSsoProvider` | infrastructure | openid-client adapter, discovery cached per process, failures not cached |
| `BeginSsoSignInUseCase`, `CompleteSsoSignInUseCase`, `SignOutSsoUseCase` | application | group rule, sealing, telemetry |
| `app/api/auth/{login,callback,logout}/route.ts` | presentation | thin, resolve use cases by string token |
| `proxy.ts` | presentation | adapter: cookie in, redirect / deny / allow out |

### Guard behaviour with SSO on

| Request | No valid credential | Valid session cookie | Header token |
| ------- | ------------------- | -------------------- | ------------ |
| Page GET | 302 → `/api/auth/login?returnTo=` | allow | allow |
| Page POST (server action) | 401 | allow if Origin allowed | allow if Origin allowed |
| `/api/*` | 401 JSON | allow (Sec-Fetch-Site + Origin checks) | allow |
| WebSocket upgrade | 401 | allow if Origin allowed | allow |
| `/api/auth/login`, `/api/auth/callback` | allow (Host check only) | allow | allow |
| `/api/auth/logout` (POST) | 401 | allow if Origin allowed | — |
| `/auth/denied`, `/auth/error` pages (GET only, no data) | allow | allow | allow |
| Webhook paths | unchanged (self-authenticated) | unchanged | unchanged |

`?token=` and the raw-token `shep_session` cookie never authenticate while SSO is on. The
`returnTo` value must be a same-origin path starting with a single `/`; anything else becomes `/`.

### Configuration

| Variable | Required | Default | Meaning |
| -------- | -------- | ------- | ------- |
| `SHEP_OIDC_ISSUER` | yes | — | Issuer URL; discovery at `/.well-known/openid-configuration` |
| `SHEP_OIDC_CLIENT_ID` | yes | — | Client id registered at the provider |
| `SHEP_PUBLIC_URL` | yes | — | Browser-facing base URL; redirect URI is `<url>/api/auth/callback`. https unless loopback |
| `SHEP_OIDC_CLIENT_SECRET` / `_FILE` | no | — | Confidential client; absent = public client with PKCE |
| `SHEP_OIDC_SCOPES` | no | `openid profile email` | Add e.g. `groups` where the provider needs it |
| `SHEP_OIDC_REQUIRED_GROUP` | no | — | Unset = admit every authenticated user |
| `SHEP_OIDC_GROUPS_CLAIM` | no | `groups` | Dot path, e.g. `realm_access.roles` |
| `SHEP_OIDC_SESSION_TTL_HOURS` | no | `12` | 1–168, absolute (not sliding) |

Any `SHEP_OIDC_*` without all required variables, a non-https non-loopback public URL, or an out
of range TTL is Invalid: the daemon refuses to start and names the problem; the proxy answers 503
if it ever reads an Invalid config.

### Groups

Read only when a required group is configured: from the validated ID token, falling back to
userinfo when the claim is absent there. Entra ID group overage (`_claim_names`) is treated as
"no groups" and documented (configure group IDs or an app role instead).

### Live-provider testing

`oidc-provider` (OpenID Certified, dev dependency) runs in-process in integration tests and in
one Playwright e2e. Mocks such as oauth2-mock-server were rejected because they only check our
own idea of the protocol (LESSONS.md, spec 082). A manual Dex smoke run is documented in the
guide.

### middleware.ts → proxy.ts

Migrated first, with no behaviour change, because the file is deprecated in Next 16 and is about
to be rewritten. The `runtime` export is removed, since a proxy file that sets it fails the
build.

## Library Analysis

| Library | Version | Purpose | Pros | Cons |
| ------- | ------- | ------- | ---- | ---- |
| openid-client | 6.9.1 | Relying party flow | Certified author, full ID token validation, PKCE, small deps (jose, oauth4webapi), ESM | ESM-only (core is already ESM) |
| oidc-provider | 9.16.4 | Test OP (dev only) | OpenID Certified, in-process, no Docker | Brings koa into dev dependencies |
| jose | 6.3.1 | (transitive) | JWKS and JWT | Not used directly |
| next-auth | 4.24.15 | rejected | Popular | Own session system, legacy v4 |
| iron-session | 9.1.1 | rejected | Simple sealing | Extra dependency for ~40 lines of node:crypto |
| oauth2-mock-server | 9.5.0 | rejected | Easy test setup | A mock, not a real OP |

## Security Considerations

- **Fail closed:** an Invalid config stops startup; a key file that cannot be read or created
  makes the proxy answer 503, as the token does today.
- **No raw-token browser path with SSO on:** `?token=` and `shep_session` are not credentials,
  and `shep_session` is cleared. The install token is a header credential only.
- **Protocol checks:** PKCE S256, state, nonce, issuer, audience, expiry and signature are all
  checked by openid-client. The flow cookie is one-shot and expires after 10 minutes, so a
  replayed callback fails.
- **Session cookie:** AES-256-GCM with a random 96-bit IV per seal, so tampering fails
  authentication; absolute expiry inside the sealed payload; `__Host-` prefix and Secure on
  https; httpOnly; key file 0600.
- **Revocation:** sign-out rotates the key, ending all sessions; deleting `web-session-key`
  does the same by hand.
- **CSRF and rebinding:** Host, Origin/Referer and Sec-Fetch-Site checks are unchanged and apply
  to SSO-authenticated requests; logout is a POST with an Origin check.
- **Open redirect:** `returnTo` accepts only same-origin paths (one leading `/`, no `//` or
  `/\`).
- **Secrets:** the client secret comes from the environment or a file and is never logged,
  stored or sent to telemetry. Error pages and logs name the failure class only.
- **Telemetry:** one `web.sso.signin` event with an `SsoSignInOutcome` enum; never subject,
  email, group names or issuer.
- **WebSocket:** the upgrade listener evaluates the same policy, so terminal and HMR sockets
  need the session as well.

## Performance Implications

- Per request: one `statSync` on the key file and one AES-GCM open of a cookie under 1 KB
  (microseconds). No network and no database on the hot path.
- Discovery and JWKS are fetched on the first sign-in and cached for the process lifetime, with
  openid-client handling key rotation. A failed discovery is not cached, so a provider outage
  recovers without a restart.
- SSO off: one extra env parse at policy read; otherwise unchanged.

## Open Questions

All questions resolved.

---

_Updated by `/shep-kit:research` — proceed with `/shep-kit:plan`_
