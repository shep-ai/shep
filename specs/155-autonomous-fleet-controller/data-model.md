# Data Model: autonomous-fleet-controller

> Entity definitions for 155-autonomous-fleet-controller

## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Overview

Three new entities in `tsp/domain/entities/fleet-controller.tsp`: the controller's policy (a
singleton), the record of every decision it makes, and the scoped admission holds it can place.
One new feature flag. No existing entity gains a column — the admission plan lives inside its
decision, and `Feature.queuedAt` stays the honest FIFO key.

## New Enums

| Enum | Members | Used for |
| --- | --- | --- |
| `FleetControllerMode` | `Advisory`, `Autonomous` | How much the controller may do once the flag is on |
| `FleetControlDecisionKind` | `AdmissionOrder`, `Hold`, `Retry`, `NoAction` | What a decision changes |
| `FleetControlDecisionStatus` | `Proposed`, `Applied`, `Stale`, `Rejected`, `Failed`, `Overridden`, `Expired` | Lifecycle of a decision |
| `FleetHoldScope` | `AgentType`, `Repository` | What a hold parks |

## New Entities

### FleetControllerPolicy

**Location:** `tsp/domain/entities/fleet-controller.tsp` — table `fleet_controller_policy` (one row)

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| id | UUID | Yes | Singleton id |
| mode | FleetControllerMode | Yes | Default `Advisory` |
| minDecisionIntervalMinutes | int32 | Yes | Minimum gap between model decisions (default 5, range 1–60) |
| maxPositionShift | int32 | Yes | Furthest a feature may be placed behind its FIFO position (default 3, range 0–10) |
| maxQueueWaitMinutes | int32 | Yes | Wait after which a feature is admitted first in FIFO order (default 120, range 10–1440) |
| holdMinFailures | int32 | Yes | Scope failures in the breaker window before a hold is a candidate (default 3) |
| holdMinSample | int32 | Yes | Finished runs in the scope before the rate counts (default 4) |
| holdFailureRatePercent | int32 | Yes | Scope failure rate before a hold is a candidate (default 50) |
| holdMaxMinutes | int32 | Yes | Cap on any hold's duration (default 60, range 5–240) |
| maxRetriesPerTick | int32 | Yes | Retries per decision (default 2, range 0–10) |
| maxAutoRetriesPerFeature | int32 | Yes | Controller retries per failed agent run (default 1, range 0–3) |
| updatedAt | utcDateTime | Yes | Last change |

Defaults live in `DEFAULT_FLEET_CONTROLLER_BOUNDS` (`domain/shared/fleet-control-bounds.ts`); a
missing row reads as the defaults.

### FleetControlDecision

**Location:** `tsp/domain/entities/fleet-controller.tsp` — table `fleet_control_decisions`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| id | UUID | Yes | Decision id |
| kind | FleetControlDecisionKind | Yes | What it changes; one model answer can produce up to three decisions (order, hold, retry) sharing `batchId` |
| batchId | UUID | Yes | Groups the decisions of one tick |
| status | FleetControlDecisionStatus | Yes | Lifecycle state |
| mode | FleetControllerMode | Yes | Mode in force when decided |
| rationale | string | Yes | Model rationale, or the deterministic reason for NoAction/Rejected/Stale/Failed |
| evidenceFingerprint | string | Yes | Fingerprint the decision was made against |
| admissionOrder | string[] | No | Ordered queued feature ids (AdmissionOrder) |
| holdId | UUID | No | Hold written by this decision (Hold) |
| retryFeatureIds | string[] | No | Features chosen for retry (Retry) |
| retryResult | string | No | JSON summary of restarted, skipped and blocked reason |
| failureReason | string | No | Validator reason or error class name |
| createdAt | utcDateTime | Yes | When decided |
| appliedAt | utcDateTime | No | When enforced |
| expiresAt | utcDateTime | No | When an AdmissionOrder plan stops applying (createdAt + 2 × minDecisionIntervalMinutes) |
| overriddenAt | utcDateTime | No | When the user overrode it |

### FleetAdmissionHold

**Location:** `tsp/domain/entities/fleet-controller.tsp` — table `fleet_admission_holds`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| id | UUID | Yes | Hold id |
| scope | FleetHoldScope | Yes | AgentType or Repository |
| agentType | AgentType | No | Set when scope is AgentType |
| repositoryPath | string | No | Set when scope is Repository |
| reason | string | Yes | Rationale shown to the user |
| decisionId | UUID | Yes | Decision that placed it |
| createdAt | utcDateTime | Yes | When placed |
| expiresAt | utcDateTime | Yes | Hard end, at most `holdMaxMinutes` after createdAt |
| liftedAt | utcDateTime | No | When the user lifted it |

**Relationships:**

- `FleetAdmissionHold.decisionId` → `FleetControlDecision.id`
- `FleetControlDecision.admissionOrder[]` and `retryFeatureIds[]` reference `Feature.id` (not
  enforced as foreign keys; ids no longer queued are ignored at drain time)
- A scope is a hold candidate again after a lift only when it has a failure that finished after
  `liftedAt` (derived, no extra column)

## Modified Entities

### FeatureFlags (settings)

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| fleetController | boolean | Yes (default false) | Enables the controller; column `feature_flag_fleet_controller` |

### IFleetRepository (port, not an entity)

Gains `getScopedFailureStats(windowMinutes, since?)` returning
`{ scope: FleetHoldScope; agentType?; repositoryPath?; failures; completed; lastFailureAt? }[]`.

## Value Objects

### FleetControlEvidence (application type, not persisted)

Queue (id, name, agent type, repository, queuedAt, FIFO position, value hint), active holds, scope
failure stats, crash triage items, paused flag, running and limit, optional calibration (spec 153)
and audit disagreement per agent type (spec 154), plus `fingerprint`.

## Migration Notes

- One migration, next free number at implementation time: `CREATE TABLE IF NOT EXISTS` for the three
  tables, indexes on `fleet_control_decisions(status, created_at)` and
  `fleet_admission_holds(scope, lifted_at, expires_at)`, and the guarded
  `ALTER TABLE settings ADD COLUMN feature_flag_fleet_controller INTEGER NOT NULL DEFAULT 0`.
- Additive only; an older build ignores the tables and the column.
