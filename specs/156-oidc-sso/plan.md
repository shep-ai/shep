## Status

- **Phase:** Planning
- **Updated:** 2026-12-30

## Architecture Overview

```
Browser ──► Node HTTP server (web-server.service.ts)
              │
              ├─ 'upgrade' ─► upgrade-guard.ts ──┐
              │                                  │   evaluateRequest(request, policy)
              └─ request ──► proxy.ts ───────────┤   (pure, request-guard.ts)
                                                 │     policy = readGuardPolicy(env)
                                                 │       ├─ token        (web-auth-token)
                                                 │       └─ sso | null   (sso-config.ts)
                                                 │     verifySession = sso-session.ts
                                                 ▼
                            allow │ deny 401/403 │ redirect /api/auth/login?returnTo=
                                                 │
         /api/auth/login ──► BeginSsoSignInUseCase ─┐
         /api/auth/callback ► CompleteSsoSignInUseCase ─┼─► IWebSsoProvider ─► openid-client ─► IdP
         /api/auth/logout ─► SignOutSsoUseCase ─────┘      IWebSessionSealer ─► sso-session.ts
                                   │                        ITelemetry (web.sso.signin)
                                   └─► isAdmittedByGroup()   (domain/shared, pure)

~/.shep/web-session-key  (0600, 32 bytes; rotated on sign-out)
```

**Two halves, one key file.** The per-request half (proxy, upgrade guard) runs outside the DI
container and imports only dependency-free modules: `sso-config.ts`, `sso-session.ts` and the
pure guard. The sign-in half (three routes) is normal Clean Architecture: thin routes resolve use
cases by string token, the use cases depend on ports, and openid-client lives in one adapter. The
two halves meet at the sealed cookie format and the key file. `SealedWebSessionAdapter`
implements `IWebSessionSealer` by delegating to `sso-session.ts`, so the format is defined once.

## Implementation Strategy

**MANDATORY TDD**: all phases with executable code follow RED-GREEN-REFACTOR.

1. **Foundation.** Move `middleware.ts` to `proxy.ts` with no behaviour change and the existing
   guard tests green: refactor before extending, and a regression stays attributable to this step.
   The TypeSpec telemetry additions and the two dependencies are independent of each other.
2. **Pure building blocks.** Parse the config, seal and open sessions, check groups and sanitise
   the return path. Each is a pure function with exhaustive unit tests, and they can be built in
   parallel. Everything later composes them.
3. **Guard.** The highest-risk change. The existing 26 request-guard tests and the upgrade-guard
   tests are first run unchanged against the SSO-off policy, which pins "byte-for-byte today's
   behaviour". New table-driven tests then cover the SSO-on matrix from research.md. The startup
   fail-fast lives beside `resolveBindHost` in `web-server.service.ts`.
4. **Flow.** The port and the adapter are tested against a live oidc-provider from the start
   (`tests/helpers/oidc/test-oidc-provider.ts`), per LESSONS "validate against a live instance".
   Use cases are unit-tested with doubles. The routes stay thin. The proxy gains redirect and
   cookie handling last, when every piece it calls exists.
5. **UI.** One account menu (signed-in name and sign-out) shown only with SSO on, plus the denied
   and error pages, each with stories.
6. **Verification and docs.** An end-to-end integration flow through the real guard, routes and
   provider, one Playwright e2e, and the user guide.

## Key Contracts

- `parseSsoConfig(env) → { kind: 'disabled' } | { kind: 'enabled'; config } | { kind: 'invalid'; problems: string[] }`.
  The problems name variables, never values.
- `sealSession(payload, key) → string` and `openSession(cookie, key, now) → payload | null`.
  The cookie is `v1.<iv>.<ciphertext>.<tag>` (base64url). null on any failure, including expiry.
- `GuardDecision` gains `{ kind: 'redirect'; location: string }`. `GuardPolicy` gains
  `sso: { publicOrigin: string; verifySession: (cookie: string | null) => boolean } | null`.
- `IWebSsoProvider.begin(returnTo) → { authorizationUrl, flow }`,
  `complete(callbackUrl, flow) → { subject, name, claims }`, `endSessionUrl() → string | null`.
- `IWebSessionSealer.seal(...)`, `.open(...)`, `.rotateKey()`.
- The use cases return presentation-agnostic results (`{ kind: 'signed-in' | 'denied' | 'failed'; ... }`).
  Routes map them to redirects and cookies.

## Testing Strategy

| Layer | Kind | What is pinned |
| ----- | ---- | -------------- |
| Domain (`sso-group-admission`, `sso-return-path`) | Unit | dot paths, string or array, exact match, missing claim; open-redirect vectors (`//`, `/\`, absolute URLs, encoded variants) |
| `sso-config` | Unit | every required/optional combination, TTL range, https rule with loopback exception, secret file read, no values in problems |
| `sso-session` | Unit | round trip, tamper (each segment), wrong key, expiry, version, key file mode 0600, rotation seen through the mtime cache |
| `request-guard` / `upgrade-guard` | Unit | all existing tests with SSO off; SSO-on matrix: page GET redirect, POST 401, API 401, header token allowed, `?token=` and `shep_session` refused, auth-route exemptions, logout Origin check, public host allowed |
| `web-server.service` | Unit | Invalid config rejects `start()` with the problem named, before listening |
| Use cases | Unit (doubles) | group denied creates no session, telemetry outcome per path, no PII in telemetry, sign-out rotates the key and returns the end-session URL |
| Adapter | Integration (live oidc-provider) | discovery, PKCE/state/nonce, wrong state, replay, wrong audience, userinfo groups, discovery failure not cached |
| Full flow | Integration (live oidc-provider + real guard + route handlers) | login → callback → page → API → logout → page redirects again |
| Browser | Playwright e2e | sign in through the provider's login form, land on the requested page, sign out |
| DI | Integration | every new token resolves in `container-bootstrap.test.ts` |

## Risks and Mitigations

| Risk | Mitigation |
| ---- | ---------- |
| The guard change weakens SSO-off behaviour | The existing tests run unchanged first; SSO-off is a separate early-return branch |
| The proxy migration breaks the build or the custom server | Done alone in task 1 with `pnpm build:web:prod` and the web e2e smoke before any SSO code |
| Login loop from cookie SameSite or Path mistakes | Lax chosen in research; the e2e test catches a loop in a real browser |
| Rotation not seen across the proxy, route and upgrade module instances | mtime-keyed key cache with a dedicated unit test; the full-flow integration test signs out and re-requests |
| openid-client ESM in the web bundle | Imported only by the core adapter, which is reached through DI from route handlers, never by the proxy; checked with `pnpm build:web:prod` (LESSONS) |
| Provider quirks (groups in userinfo, Entra overage) | Userinfo fallback tested live; overage documented |
| Secrets in logs or telemetry | Problems name variables only; a telemetry test asserts the property set |

## Rollback

SSO is opt-in by environment. Unsetting the `SHEP_OIDC_*` variables and `SHEP_PUBLIC_URL`
returns to today's behaviour without any data migration. Reverting the branch removes the routes
and the proxy branch. The `web-session-key` file is inert without SSO and can be deleted.
