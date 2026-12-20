# Data Model: fleet-breaker-autonomy

> Entity definitions for 152-fleet-breaker-autonomy

## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Overview

The breaker gains a persisted, fleet-wide **trip record** that is independent of the queue pause
(LESSONS: two independent gates need two independent markers), two branching enums, one
notification event with its per-event toggle, and one telemetry event. All new fields are
optional, so existing fixtures and rows stay valid. The only behavioural default that changes is
`circuitBreakerAutoPauseQueue`, which is resolved in `domain/shared/fleet-breaker.ts`. There is no
data back-fill.

## New Entities

### FleetBreakerTrip

**Location:** `tsp/domain/entities/fleet-overview.tsp`

| Property  | Type                  | Required | Description |
| --------- | --------------------- | -------- | ----------- |
| trippedAt | utcDateTime           | Yes      | When the evaluator recorded the trip (the guarded write's timestamp) |
| reason    | string                | Yes      | Human-readable reason from `judgeFleetBreaker` (counts and thresholds only) |
| trigger   | FleetBreakerTrigger   | Yes      | Which threshold tripped |

**Relationships:**

- Stored on `WorkflowConfig.breakerTrip` (settings column `workflow_breaker_trip`, JSON).
- Reported on `FleetOverview.breakerTrip` only while open, meaning it was recorded after
  `WorkflowConfig.breakerAcknowledgedAt`.

## Modified Entities

### WorkflowConfig (`tsp/domain/entities/settings.tsp`)

**Changes:**

- `breakerTrip?: FleetBreakerTrip` (new). It is written only by
  `ISettingsRepository.recordBreakerTrip` and closed by the acknowledgement that `fleet resume`
  stamps.
- `circuitBreakerAutoPauseQueue?: boolean`: the doc changes to "default true". NULL resolves to
  true and explicit false is respected.

### FleetOverview (`tsp/domain/entities/fleet-overview.tsp`)

**Changes:**

- `breakerTrip?: FleetBreakerTrip` (new): the open recorded trip, for display on every surface.

### NotificationEventConfig (`tsp/domain/entities/settings.tsp`)

**Changes:**

- `fleetBreakerTripped?: boolean = true` (new; settings column `notif_evt_fleet_breaker_tripped`).

## Enums

### FleetBreakerTrigger (new)

**Location:** `tsp/common/enums/` (next to the fleet enums)

| Value               | Description |
| ------------------- | ----------- |
| ConsecutiveFailures | `consecutiveFailureThreshold` runs failed in a row inside the window |
| FailureRate         | Rolling failure rate ≥ `failureRateThresholdPercent` with at least the minimum sample |

### BreakerEvaluationSource (new)

| Value  | Description |
| ------ | ----------- |
| Worker | The failing feature-agent worker, before it drains the capacity queue |
| Daemon | The 60-second watcher in `shep start` / `shep ui` |

### NotificationEventType (modified)

| Value               | Description |
| ------------------- | ----------- |
| FleetBreakerTripped | `fleet_breaker_tripped`; the fleet circuit breaker recorded a trip (severity Error) |

### TelemetryEvent (modified)

| Value               | Description |
| ------------------- | ----------- |
| FleetBreakerTripped | `fleet.breaker.tripped`; properties `trigger: FleetBreakerTrigger`, `source: BreakerEvaluationSource`, `autoPaused: boolean` |

## Persistence

Migration `177-add-fleet-breaker-trip` (renumber if a sibling spec lands first):

| Column | Type | Default | Notes |
| ------ | ---- | ------- | ----- |
| `settings.workflow_breaker_trip` | TEXT | NULL | JSON `{trippedAt, reason, trigger}`; guarded writes only |
| `settings.notif_evt_fleet_breaker_tripped` | INTEGER | 1 | Per-event notification toggle |
