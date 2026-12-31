## Problem Statement

The web control center is protected by one per-install bearer token (`~/.shep/web-auth-token`)
plus Host, Origin and fetch-metadata checks. That is fine on loopback, but it does not work for
an operator who runs Shep on a remote box (behind `SHEP_BIND_HOST` / `SHEP_ALLOW_PUBLIC_BIND` /
`SHEP_ALLOWED_HOSTS` or a reverse proxy) and wants to reach it with their organization's
identity provider:

- There is no SSO. The only way in is handing around a long-lived secret.
- HTML pages are served without any credential unless `SHEP_WEB_REQUIRE_TOKEN=1` is set, and the
  first page response sets a session cookie that holds the raw install token. Anyone who can
  reach the port gets full control. Today the loopback Host check is the only thing that stops
  this.
- Putting an identity-aware proxy in front works, but it is extra infrastructure and still ends
  in the shared raw token.

The operator needs a single-user OpenID Connect sign-in. The provider decides who may sign in;
Shep can optionally require one group on top of that.

## Scope

In scope:

- Opt-in OIDC sign-in for the web daemon, enabled when the required environment variables are
  set (issuer, client id, public base URL for the redirect URI; a client secret is optional,
  without one Shep is a public client using PKCE).
- Provider discovery (`/.well-known/openid-configuration`), authorization code flow with PKCE
  (S256), `state` and `nonce`, ID token validation (signature through JWKS, `iss`, `aud`, `exp`,
  `nonce`).
- Optional required group (`SHEP_OIDC_REQUIRED_GROUP`) checked against a configurable claim
  (`SHEP_OIDC_GROUPS_CLAIM`, default `groups`). Unset means admit every authenticated user.
- A Shep session cookie (httpOnly, `SameSite=Lax` for the callback, `Secure` when the public URL
  is https) that is signed or encrypted with a per-install secret, never the raw install token,
  with a bounded lifetime.
- Login, callback and logout routes; a sign-out control in the web UI; a clear error page for a
  denied user (missing group) and for a provider that cannot be reached.
- The same rule on every surface the current guard covers: pages, server actions, `/api/*`, and
  the WebSocket upgrade path (`upgrade-guard.ts`).
- The install token as a header credential (`Authorization: Bearer`, `x-shep-token`) keeps
  working for API, A2A and scripts while SSO is on. The `?token=` page bootstrap and the
  raw-token cookie do not.
- Externally authenticated webhook paths (`EXTERNALLY_AUTHENTICATED_PATHS`) are unchanged.
- Startup validation: a partial configuration (for example an issuer without a client id) stops
  the daemon with a message naming the missing variable, rather than running unprotected.
- Docs: configuration guide entries, a "Single sign-on" guide with a provider example, and the
  CLAUDE.md environment-variable list.

Out of scope:

- Multiple users, roles, per-user permissions or per-user audit.
- Configuring SSO through Shep settings or the web UI.
- SAML, LDAP, or OIDC for the CLI and TUI (those run locally and do not go through the guard).
- Token refresh against the provider. The Shep session has its own lifetime and the user signs
  in again when it ends.
- Front-channel or back-channel logout from the provider (sign-out clears the Shep session and,
  when the provider advertises `end_session_endpoint`, redirects there).

## Success Criteria

- [ ] With no OIDC variables set, every existing request-guard, upgrade-guard and A2A test passes
      unchanged and the daemon behaves exactly as before.
- [ ] With OIDC configured, an unauthenticated page request redirects to the provider. After a
      successful callback the user lands on the page they asked for, and `/api/*`, server actions
      and the WebSocket work with the session cookie.
- [ ] With OIDC configured, an unauthenticated `/api/*` request answers 401 JSON, not a redirect.
- [ ] With `SHEP_OIDC_REQUIRED_GROUP` set, a user whose groups claim lacks the group gets a 403
      page and no session. A user who has it gets in. With it unset, any authenticated user gets
      in.
- [ ] A callback with a wrong `state`, a reused or wrong `nonce`, an ID token from another
      issuer or audience, or an expired ID token is refused and creates no session.
- [ ] With SSO on, `?token=<install token>` and a cookie that holds the raw install token do not
      authenticate a browser, while `Authorization: Bearer <install token>` and `x-shep-token`
      still authenticate API and A2A calls.
- [ ] The session cookie cannot be forged or altered (tampering is detected), expires after its
      configured lifetime, and sign-out invalidates it.
- [ ] A partial OIDC configuration stops `shep start` / `shep ui` with an error naming the
      missing variable.
- [ ] Host, Origin/Referer and Sec-Fetch-Site checks still apply to SSO-authenticated requests,
      and the login and callback routes are covered by the Host check.
- [ ] Telemetry records at most a content-free `web.sso.signin` outcome (success, denied group,
      failed), never the subject, email, group names or issuer.
- [ ] Verified end to end against a live OIDC provider in an integration or e2e test (for
      example a local Keycloak, Dex or a mock OIDC server container), not only with fetch mocks.

## Affected Areas

| Area | Impact | Reasoning |
| ---- | ------ | --------- |
| `infrastructure/services/web-auth/request-guard.ts` | High | Pure policy gains an SSO mode: session credential, header-only token, redirect versus 401 decision |
| `infrastructure/services/web-auth/guard-policy.ts` | Medium | Reads and validates the OIDC environment variables |
| `infrastructure/services/web-auth/upgrade-guard.ts` | Medium | WebSocket handshake must accept the SSO session and refuse the raw token cookie |
| New `infrastructure/services/web-auth/oidc/` | High | Discovery, PKCE, code exchange, ID token validation, session sealing |
| `src/presentation/web/middleware.ts` | Medium | Redirects to login, sets and clears the session cookie |
| New web routes `app/api/auth/{login,callback,logout}` | Medium | The OIDC flow entry points, kept thin over the core service |
| Web UI header / settings | Low | Signed-in indicator, sign-out control and denied or error page, each with a story |
| Daemon start (`shep start`, `shep ui`, `_serve`) | Low | Fail fast on a partial configuration |
| Telemetry (`tsp/common/enums/telemetry.tsp`, event map) | Low | `TelemetryEvent.WebSsoSignIn` and an `SsoSignInOutcome` enum |
| `src/presentation/web/middleware.ts` → `proxy.ts` | Low | Next 16 deprecates `middleware.ts`; migrated first with no behaviour change |
| Docs (`docs/guides/configuration.md`, new SSO guide, `CLAUDE.md`) | Low | New environment variables and setup steps |

## Dependencies

- Builds on the existing control-center request guard and WebSocket upgrade guard (no spec;
  `request-guard.ts`, `upgrade-guard.ts`).
- 149-agent-activity-stream: the A2A endpoint and agent card must keep accepting the install token
  as a header credential.
- 082-messaging-remote-control: its gateway OAuth client is a different concern (Shep as a
  client of the Commands.com Gateway) and is not reused. LESSONS.md records that it was never
  validated against a live provider, which is why a live-provider test is a success criterion
  here.

## Size Estimate

**M** - One new infrastructure module (OIDC client and session sealing), a policy extension
with strong existing test coverage to mirror, three thin routes, a small UI surface and docs. No
entity and no migration, because configuration lives in environment variables; TypeSpec gains
only a telemetry event and its outcome enum. The main
risk is security correctness and the live-provider test setup, not the amount of code.

---

_Generated by `/shep-kit:new-feature` — proceed with `/shep-kit:research`_
