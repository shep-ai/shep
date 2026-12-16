# Fleet controller

Spec: [`specs/155-autonomous-fleet-controller`](../../specs/155-autonomous-fleet-controller/).
User guide: [`docs/guides/fleet-controller.md`](../guides/fleet-controller.md).

A bounded, agent-owned controller for the whole fleet (VSM S3). It reads the current fleet,
and within hard limits decides the order queued features are admitted in, whether to hold one
failing agent type or repository for a while, and which crashed runs to retry. Off by default
behind the `fleetController` feature flag.

## Decision rights

| May decide | Within | Never |
| --- | --- | --- |
| Admission order | No feature more than `maxPositionShift` places behind its arrival position; anything waiting `maxQueueWaitMinutes` goes first | Skip the dependency gate, the capacity claim or the pause |
| Hold one scope (`FleetHoldScope.AgentType` or `Repository`) | Only a scope in the candidate set (`holdCandidates`), at most `holdMaxMinutes` | Pause the whole fleet, resume a pause, re-hold a scope a person lifted without a newer failure |
| Retry crashed runs | Only `crash` triage items, at most `maxRetriesPerTick` per decision and `maxAutoRetriesPerFeature` per agent run, never while paused | Approve or reject a gate, change settings or limits |

`controller-authority.architecture.test.ts` fails if the controller's code imports the pause,
approval or settings paths.

## Modes

`FleetControllerPolicy.mode` (default `FleetControllerMode.Advisory`):

- **Advisory** — decisions are recorded as `Proposed`; a person applies them.
- **Autonomous** — validated decisions are enforced at once and recorded `Applied`.

A missing policy row reads as Advisory with `DEFAULT_FLEET_CONTROLLER_BOUNDS`
(`domain/shared/fleet-control-bounds.ts`); `FLEET_CONTROLLER_BOUND_RANGES` limits what a
person can set.

## Closure path

`RunFleetControllerUseCase` runs inside spec 152's 60-second fleet tick
(`createFleetBreakerWatcher`), right after `EvaluateFleetBreakerUseCase`, through
`thenRunIsolated` so a controller error never stops the breaker:

1. flag off → `Disabled` (only settings were read);
2. expire plans, holds and proposals past their end (`expireDueDecisions`);
3. last decision younger than `minDecisionIntervalMinutes` → `Skipped`;
4. `ObserveFleetForControlUseCase` builds the evidence: queue (agent type, value hint from
   `ResolveFeatureValueHintsUseCase`), capacity, holds, `getScopedFailureStats`, crashed runs,
   the audit disagreement rate (spec 154), the candidate set and a fingerprint;
5. nothing to choose → `NoAction` without a model call;
6. one `IStructuredAgentCaller` call (`buildFleetControlPrompt`, `FLEET_CONTROL_SCHEMA`, one
   turn, no tools, MCP off, `FLEET_CONTROL_TIMEOUT_MS`, agent type from settings) — a throw
   records `Failed` with the error class name only;
7. `validateFleetControlAnswer` → `Rejected` with the reason when anything lies outside the
   candidates;
8. observe again; a different fingerprint → `Stale`;
9. Advisory records `Proposed`; Autonomous enforces through `ApplyFleetControlDecisionUseCase`
   and drains the queue once (`AdmitQueuedFeaturesUseCase`);
10. one content-free `fleet.controller.decided` telemetry event.

Failed, Rejected and Stale enforce nothing.

## Enforcement on the admission path

`FleetAdmissionPolicy` is the only change on the hot path. `AdmitQueuedFeaturesUseCase` walks
the order it returns and `FeatureCapacityService.snapshot()` / `getQueuePosition()` number the
queue the same way (held features last, `held: true`). With the flag off it returns the queue
untouched and reads nothing else; any read failure falls back to arrival order. The ordering
rules themselves are pure: `orderAdmission` in `domain/shared/fleet-admission-order.ts`.

## Overrides

The user always wins. `ManageFleetControllerUseCase`:

| Action (`FleetControllerAction`) | Effect |
| --- | --- |
| `SwitchToAdvisory` / `SwitchToAutonomous` | Saves the mode; the active plan and open proposals become `Overridden` |
| `ApplyProposal` | Re-observes and re-validates (`stillValid`); a proposal the fleet moved past becomes `Stale` |
| `LiftHold` | Stamps `liftedAt`; the hold's decision becomes `Overridden` |
| `ClearPlan` | The active plan becomes `Overridden`; arrival order returns |

`fleetControllerActions(view)` decides which actions are offered; the CLI, the web drawer and
the TUI overlay render exactly that list (`ManageFleetControllerUseCase.perform`).

## Persistence

Migration 181 creates `fleet_controller_policy`, `fleet_control_decisions` and
`fleet_admission_holds` and adds `settings.feature_flag_fleet_controller`.
`SQLiteFleetControlRepository` implements `IFleetControlRepository` (registered by
`register-fleet-controller.ts`).

## Surfaces

| Surface | Entry point |
| --- | --- |
| CLI | `shep fleet controller show|set|apply|lift|clear-plan|decisions`; one line in `shep fleet status` |
| Web | Controller panel in the fleet triage drawer, badge beside the fleet bar (`app/actions/fleet-controller.ts`) |
| TUI | `m` or the command palette in the feature console |

## Relation to other controls

- The **breaker** (spec 152) parks the whole fleet; the controller never resumes it and adds no
  timer of its own.
- The **supervisor** (spec 093) decides gates of one feature; the controller never approves.
- **Agent coordination** (spec 141) orders two overlapping features through a dependency edge;
  the controller only orders admission and never writes dependencies.
