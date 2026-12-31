# Data Model: oidc-sso

> Entity definitions for 156-oidc-sso

## Status

- **Phase:** Planning
- **Updated:** 2026-12-30

## Overview

No new entities, no entity changes, and no migration. SSO configuration comes from environment
variables, and sessions are stateless sealed cookies under a per-install key file. TypeSpec gains
only the telemetry event and its outcome enum.

## New Entities

None.

## Modified Entities

None.

## Enums

### TelemetryEvent (modified)

**Location:** `tsp/common/enums/telemetry.tsp`

| Member         | Value            | Description                                    |
| -------------- | ---------------- | ---------------------------------------------- |
| `WebSsoSignIn` | `web.sso.signin` | A browser sign-in through OpenID Connect ended |

### SsoSignInOutcome (new)

**Location:** `tsp/common/enums/telemetry.tsp`

| Member        | Description                                                   |
| ------------- | ------------------------------------------------------------- |
| `Succeeded`   | The provider authenticated the user and a session was created |
| `DeniedGroup` | Authenticated, but the required group was missing             |
| `Failed`      | The flow failed (provider error, state or nonce mismatch, …)  |

Property map entry (`telemetry-events.ts`, application layer):
`[TelemetryEvent.WebSsoSignIn]: { outcome: SsoSignInOutcome; groupRequired: boolean }`.

## Value Objects (TypeScript only, not persisted)

### Sealed session payload (`sso-session.ts`)

| Field  | Type   | Description                                       |
| ------ | ------ | ------------------------------------------------- |
| `v`    | number | Payload version (1)                               |
| `sub`  | string | Provider subject, for display and sign-out only   |
| `name` | string | Display name (`name`, `preferred_username` or `email`) |
| `iat`  | number | Issued at (epoch seconds)                         |
| `exp`  | number | Absolute expiry (epoch seconds)                   |

### Sealed flow payload (`sso-session.ts`)

| Field          | Type   | Description                              |
| -------------- | ------ | ---------------------------------------- |
| `state`        | string | OAuth state                              |
| `nonce`        | string | OIDC nonce                               |
| `codeVerifier` | string | PKCE verifier                            |
| `returnTo`     | string | Sanitised same-origin path               |
| `exp`          | number | Expiry, 10 minutes after the flow starts |

### Files

| Path                         | Mode | Content                                  |
| ---------------------------- | ---- | ---------------------------------------- |
| `<SHEP_HOME>/web-session-key` | 0600 | 32 random bytes; rotated on sign-out     |
