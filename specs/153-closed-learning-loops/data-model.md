# Data Model: closed-learning-loops

> Entity definitions for 153-closed-learning-loops

## Status

- **Phase:** Implemented
- **Updated:** 2026-12-15

## Overview

No new entities. Three existing TypeSpec types gain optional fields, two
enums gain a member, and two pure domain value types are added in TypeScript
(not persisted). Every new field is optional, so existing fixtures compile
unchanged and existing rows read as "unset".

## New Entities

None.

## Modified Entities

### OpportunityWeights (`tsp/domain/entities/opportunity.tsp`)

| Field | Type | Required | Description |
| ----- | ---- | -------- | ----------- |
| calibrateEstimates | boolean | No | Apply outcome calibration to this space's scores and line; unset means on |

Column: `opportunity_weights.calibrate_estimates INTEGER NULL` (migration 178).

### LearnedHarnessVersion (`tsp/domain/entities/learned-harness.tsp`)

| Field | Type | Required | Description |
| ----- | ---- | -------- | ----------- |
| adoptedBy | string | No | Who adopted it: `policy` or the person's actor id; unset on rows adopted before 153 (treated as a person) |
| regressionKeptAt | utcDateTime | No | When a person chose to keep it despite a regression |
| regressionKeptBy | string | No | Who kept it |

Columns: `learned_harness_versions.adopted_by TEXT NULL`,
`regression_kept_at INTEGER NULL` (epoch ms), `regression_kept_by TEXT NULL` (migration 178).

## Value Objects

### EstimateCalibration (`domain/shared/estimate-calibration.ts`, not persisted)

| Field | Type | Description |
| ----- | ---- | ----------- |
| applied | boolean | Whether any factor differs from 1 |
| hoursFactor | number | Actual ÷ estimated review hours, clamped to [0.5, 3]; 1 below the floor |
| confidenceFactorBySource | Record<OpportunitySource, number> | Source solved rate ÷ space solved rate, clamped to [0.5, 1.5]; 1 below the floor |
| timed | number | Outcomes with actual hours |
| judged | number | Outcomes judged Solved or Persisting |
| needed | number | Timed outcomes still needed before the hours factor applies |

### ScoredOpportunity.estimate (`domain/shared/opportunity-score.ts`)

| Field | Type | Description |
| ----- | ---- | ----------- |
| reviewHours | number | As stored |
| confidence | number | As stored |
| calibratedReviewHours | number | `reviewHours × hoursFactor`, capped at `MAX_REVIEW_HOURS` |
| calibratedConfidence | number | `confidence × source factor`, capped at 1 |

`OpportunityLine` gains `rawUsedHours`; `usedHours` becomes calibrated.

`OutcomeCalibration` gains `bySource: Record<OpportunitySource, { judged, solved }>`.

## Enums

### DecisionKind (`tsp/agents/decision.tsp`)

| Value | Description |
| ----- | ----------- |
| HarnessRegression (`harness_regression`) | The adopted learned harness regressed against its parent; roll back or keep (spec 153) |

### TelemetryEvent (`tsp/common/enums/telemetry.tsp`)

| Value | Description |
| ----- | ----------- |
| HarnessRegressionDetected (`harness.version.regression-detected`) | Properties: `origin: HarnessOrigin`, `autoRolledBack: boolean` — content-free |

### HarnessRegressionCheckOutcome (`tsp/common/enums/learned-harness.tsp`)

| Value | Description |
| ----- | ----------- |
| Disabled | Self-learning is off |
| NotAdopted | The version is not the adopted one |
| NotRegressed | No regression (a pending question is settled as Recovered) |
| Kept | A person already kept the regressed version |
| RolledBack | The policy rolled the version back to its parent |
| Asked | A person was asked (no question when collaboration is off) |
| AlreadyAsked | A question is already pending |
| Failed | The check could not finish; nothing changed |

