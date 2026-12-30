# Single Sign-On (OpenID Connect)

Shep's control center (the web UI served by `shep start` / `shep ui`) can sign browsers in
through your OpenID Connect provider instead of the per-install token. It is meant for running
Shep on a shared box behind a reverse proxy: the provider decides who may sign in, and Shep can
additionally require one group.

It is single-user, like the rest of Shep: everyone who signs in gets the same full control
center. There are no roles, per-user permissions or per-user audit.

SSO is off unless a `SHEP_OIDC_*` variable is set, and nothing changes while it is off.

## What changes when SSO is on

| Who | Before | With SSO |
| --- | ------ | -------- |
| A browser opening a page | Loopback only, or the install token | Redirected to the provider; signed in by a session cookie |
| A browser calling `/api/*` | Token cookie | Session cookie; `401` JSON without one (never a redirect) |
| WebSocket (dev HMR) | Token cookie | Session cookie; `401` without one |
| Scripts, A2A, server-to-server | `Authorization: Bearer <token>` or `x-shep-token` | **Unchanged** |
| `?token=<install token>` and the `shep_session` cookie | Log a browser in | **Refused**; a leftover `shep_session` cookie is deleted |

The Host, Origin/Referer and `Sec-Fetch-Site` checks still apply to every request, signed in or
not, including the sign-in routes.

## Configuration

Set these in the environment of `shep start` or `shep ui`:

| Variable | Required | Default | Meaning |
| -------- | -------- | ------- | ------- |
| `SHEP_OIDC_ISSUER` | yes | — | The provider's issuer URL, exactly as its discovery document states it (it must equal the ID token's `iss`) |
| `SHEP_OIDC_CLIENT_ID` | yes | — | The client (application) ID registered at the provider |
| `SHEP_PUBLIC_URL` | yes | — | The origin browsers use to reach Shep, e.g. `https://shep.example.com` — scheme, host and port only, no path |
| `SHEP_OIDC_CLIENT_SECRET` | no | — | Client secret for a confidential client (sent with HTTP Basic). Omit for a public client, which uses PKCE alone |
| `SHEP_OIDC_CLIENT_SECRET_FILE` | no | — | Path of a file holding the secret instead (for container secrets). Set this or `SHEP_OIDC_CLIENT_SECRET`, not both |
| `SHEP_OIDC_SCOPES` | no | `openid profile email` | Space-separated scopes to request; must include `openid` |
| `SHEP_OIDC_REQUIRED_GROUP` | no | unset — admit everyone the provider signs in | The group a user must have |
| `SHEP_OIDC_GROUPS_CLAIM` | no | `groups` | The claim holding the groups: a name, or a dot path such as `realm_access.roles` |
| `SHEP_OIDC_SESSION_TTL_HOURS` | no | `12` | How long a Shep session lasts, in whole hours from 1 to 168. There is no refresh: the user signs in again afterwards |

`SHEP_OIDC_ISSUER` and `SHEP_PUBLIC_URL` must use `https`; plain `http` is accepted only for
`localhost`, `127.0.0.1` and `::1`. The host of `SHEP_PUBLIC_URL` is allowed automatically, so
it does not also need to go in `SHEP_ALLOWED_HOSTS`.

A partial or invalid configuration never means "SSO off". The daemon refuses to start and
names every problem — on the terminal for `shep ui`, in `~/.shep/daemon.log` for `shep start` —
and a running proxy answers `503` until the configuration is fixed.

### Register Shep at your provider

- **Redirect URI:** `<SHEP_PUBLIC_URL>/api/auth/callback`, e.g.
  `https://shep.example.com/api/auth/callback`
- **Grant type:** authorization code (Shep always uses PKCE with S256)
- **Client type:** confidential with a secret, or public without one

### Example: behind a reverse proxy

```bash
export SHEP_PUBLIC_URL=https://shep.example.com
export SHEP_OIDC_ISSUER=https://id.example.com/realms/engineering
export SHEP_OIDC_CLIENT_ID=shep
export SHEP_OIDC_CLIENT_SECRET_FILE=/run/secrets/shep-oidc
export SHEP_OIDC_REQUIRED_GROUP=shep-admins
shep start
```

Keep the daemon on loopback and let the reverse proxy (which terminates TLS) forward to
`http://localhost:4050`. Binding Shep itself to another interface still needs `SHEP_BIND_HOST`
and `SHEP_ALLOW_PUBLIC_BIND=1` — see [configuration.md](./configuration.md#environment-variables).

## The required group

With `SHEP_OIDC_REQUIRED_GROUP` unset Shep reads no group claim at all: whoever the provider
signs in gets in, so restrict access at the provider (assignments, conditional access).

With it set, Shep looks for the claim named by `SHEP_OIDC_GROUPS_CLAIM` in the validated ID
token and, only if the claim is absent there, in the userinfo response. The claim may be a
string or an array of strings; the match is exact and case-sensitive. A user without the group
lands on `/auth/denied`, which does not name the group, and gets no session.

## Provider notes

| Provider | Issuer | Groups |
| -------- | ------ | ------ |
| Keycloak | `https://<host>/realms/<realm>` | Add a *Group Membership* mapper with claim name `groups` (turn *Full group path* off), or require a realm role with `SHEP_OIDC_GROUPS_CLAIM=realm_access.roles` |
| Authentik | `https://<host>/application/o/<slug>/` (with the trailing slash) | Sent as `groups` with the `profile` scope |
| Microsoft Entra ID | `https://login.microsoftonline.com/<tenant-id>/v2.0` | Enable the groups claim on the app registration. It carries group **object IDs**, so set `SHEP_OIDC_REQUIRED_GROUP` to the group's object ID. Above about 200 groups Entra sends an overage reference instead of the list, and Shep denies the user; use an app role instead and `SHEP_OIDC_GROUPS_CLAIM=roles` |
| Google | `https://accounts.google.com` | No groups claim. Leave `SHEP_OIDC_REQUIRED_GROUP` unset and restrict the OAuth client (an *Internal* Workspace app) |
| Dex | The `issuer` in Dex's config | Request the groups scope: `SHEP_OIDC_SCOPES="openid profile email groups"` |

## Signing out

**Sign out** in the sidebar footer ends **every** browser session at once: Shep keeps no list
of sessions, so it rotates the key that seals them (`~/.shep/web-session-key`, readable by the
owner only). Deleting that file has the same effect. If the provider advertises an
`end_session_endpoint`, the browser continues there so the provider session can end too;
otherwise it returns to the control center, which starts a new sign-in.

## Cookies

| Cookie | Holds | Attributes |
| ------ | ----- | ---------- |
| `__Host-shep_sso` (`shep_sso` on plain-http loopback) | The sealed session: subject, display name, expiry | `HttpOnly`, `Secure` on https, `SameSite=Lax`, `Path=/`, `Max-Age` = session lifetime |
| `__Secure-shep_sso_flow` (`shep_sso_flow` on loopback) | The sealed sign-in attempt (state, nonce, PKCE verifier, return path) | `HttpOnly`, `SameSite=Lax`, `Path=/api/auth/callback`, `Max-Age=600`; deleted by the callback |

Both are encrypted and authenticated (AES-256-GCM), so the browser can neither read nor alter
them. `SameSite=Lax` rather than `Strict` is deliberate: the callback is a cross-site navigation
from the provider, and a Strict cookie would be withheld from the redirect that follows.

## Telemetry

Each sign-in attempt records one `web.sso.signin` event with the outcome (`succeeded`,
`denied-group` or `failed`) and whether a group was required — never the subject, email, group
names or issuer. See [telemetry](../telemetry.md).

## Manual smoke test with Dex

Dex's mock connector signs in a fixed user who belongs to the group `authors`. Save as
`dex.yaml`:

```yaml
issuer: http://127.0.0.1:5556/dex
storage:
  type: memory
web:
  http: 0.0.0.0:5556
connectors:
  - type: mockCallback
    id: mock
    name: Mock
staticClients:
  - id: shep
    name: Shep
    secret: shep-dev-secret
    redirectURIs: ['http://localhost:4050/api/auth/callback']
```

```bash
docker run --rm -p 5556:5556 -v "$PWD/dex.yaml:/etc/dex/config.yaml" \
  ghcr.io/dexidp/dex dex serve /etc/dex/config.yaml

SHEP_OIDC_ISSUER=http://127.0.0.1:5556/dex SHEP_OIDC_CLIENT_ID=shep \
SHEP_OIDC_CLIENT_SECRET=shep-dev-secret SHEP_PUBLIC_URL=http://localhost:4050 \
SHEP_OIDC_SCOPES="openid profile email groups" SHEP_OIDC_REQUIRED_GROUP=authors \
shep ui --port 4050
```

Open `http://localhost:4050/settings`: you are sent to Dex, then back to Settings signed in.
Set `SHEP_OIDC_REQUIRED_GROUP=other` and sign in again to see `/auth/denied`.
