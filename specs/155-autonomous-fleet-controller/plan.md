## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Architecture Overview

```
                   spec 152 fleet tick (daemon, after breaker)
                                 │
                                 ▼
 ┌────────────────────── RunFleetControllerUseCase ─────────────────────┐
 │ flag off? mode? interval elapsed? ──no──► return Disabled/Skipped     │
 │        │                                                              │
 │        ▼                                                              │
 │ ObserveFleetForControlUseCase ── overview, triage, capacity snapshot, │
 │   (evidence + fingerprint)        scoped failure stats, holds,        │
 │        │                          value hints, [153 calib], [154 rate]│
 │        ▼                                                              │
 │ domain/shared/fleet-control-bounds  ── candidate holds / retries,    │
 │        │                               admission bounds (pure)        │
 │        ▼                                                              │
 │ no candidates & queue < 2 ──► record NoAction (no model call)         │
 │        │                                                              │
 │        ▼                                                              │
 │ IStructuredAgentCaller (1 turn, no tools, no MCP, timeout)            │
 │        │                                                              │
 │        ▼                                                              │
 │ domain/shared/fleet-control-answer.validate ── reject ► Rejected      │
 │        │                                                              │
 │        ▼                                                              │
 │ re-observe, fingerprint equal? ── no ► Stale                          │
 │        │                                                              │
 │        ▼                                                              │
 │ Advisory ► record Proposed      Autonomous ► ApplyFleetControlDecision│
 └───────────────────────────────────────────────┬──────────────────────┘
                                                 │
           ┌─────────────────────────────────────┼─────────────────────────┐
           ▼                                     ▼                         ▼
    store admission plan              write FleetAdmissionHold     RetryFailedFleetFeatures
           │                                     │                 (featureIds = chosen)
           └──────────────┬──────────────────────┘
                          ▼
 AdmitQueuedFeaturesUseCase ─► FleetAdmissionPolicy.order(queued)
      (unchanged claim,          flag off / no plan ► FIFO
       dependency gate,          drop held scopes, apply plan
       pause check)              within maxPositionShift, maxQueueWait
```

Clean Architecture dependency rule: domain/shared holds every rule as pure functions; application use cases depend
on `IFleetControlRepository`, `IFleetRepository`, `IFeatureRepository`, `IAgentRunRepository`,
`IStructuredAgentCaller`, `ISettingsRepository`, `ITelemetry` and existing use cases; SQLite and
DI wiring live in infrastructure; CLI, web and TUI call only `ManageFleetControllerUseCase` and
`GetFleetOverviewUseCase`.

## Implementation Strategy

1. **Model first (phase 1).** TypeSpec entities and enums, the `fleetController` flag through the
   full LESSONS wiring checklist, one migration creating three tables plus the flag column, the
   repository and its mapper. Nothing reads them yet, so this phase cannot change behaviour.
2. **Rules as pure functions (phase 2).** Candidate computation, admission ordering with both
   starvation bounds, and answer validation are the safety core; they are written and exhaustively
   unit-tested before any I/O exists.
3. **Observation (phase 3).** Scoped failure statistics on `IFleetRepository`, value-hint
   resolution, and the evidence snapshot with a stable fingerprint. Optional inputs from 153/154
   are read through their own use cases when their flags are on, omitted otherwise.
4. **Decision and enforcement (phase 4).** The tick use case and the apply use case, split so the
   user's "apply this proposal" goes through exactly the same enforcement code.
5. **Admission path and tick (phase 5).** `FleetAdmissionPolicy` is injected into
   `AdmitQueuedFeaturesUseCase` as the only change on the hot path; `FeatureCapacityService.snapshot()`
   reports queue positions through the same policy so every surface shows the real order. The
   controller is registered on spec 152's fleet tick after the breaker.
6. **Surfaces (phase 6, parallel).** CLI, web and TUI each implement the same action list
   (show, set mode, apply proposal, lift hold, clear plan) from one pure action builder
   (LESSONS "parity is part of the feature").
7. **Docs and verification (phase 7).** Architecture and user docs, domain-models listing, then the
   full local CI sequence.

## Files to Create/Modify

See `filesToCreate` and `filesToModify`. The migration number is the next free one at
implementation time (174–176 are taken on main; siblings 152–154 may claim the next ones), so the
file is listed as `NNN-create-fleet-controller.ts`.

## Testing Strategy (TDD: Tests FIRST)

Every implementation task runs RED (failing test first), GREEN (smallest code to pass),
REFACTOR (cleanup with tests green); the cycles are listed per task in tasks.yaml.

- **Domain (unit, exhaustive):** bounds — thresholds, sample floors, lifted-scope exclusion, paused
  fleet yields no retry candidates; ordering — FIFO with no plan, plan honoured within shift,
  over-shift clamped, over-wait first, held scopes removed, unknown ids ignored, stable for ties;
  answer validation — every out-of-set id, duplicate, oversized list and unknown enum rejected.
- **Application (unit, mocked ports):** observe builds identical fingerprints for identical state and
  different ones for any queue, hold or failure change; run records NoAction without calling the
  model, Rejected on invalid answers, Stale on fingerprint change, Failed on timeout, Proposed in
  Advisory and Applied in Autonomous; apply never touches pause or limits; manage enforces
  override semantics.
- **Architecture test:** the controller's use cases do not import or inject
  `SetFleetQueuePauseUseCase`, `UpdateSettingsUseCase`, `ApproveAgentRunUseCase` or
  `RejectAgentRunUseCase`.
- **Regression lock on the drain:** with the flag off, `AdmitQueuedFeaturesUseCase` admits in exactly
  the order of `listQueued()` and the policy makes no controller repository call.
- **Integration:** repository round-trips every column (mapper and SQL in sync), migration is
  idempotent, scoped failure statistics on a real SQLite database.
- **Presentation:** CLI command tests, component test and Storybook stories (Default, Advisory with
  proposals, Autonomous with holds, Loading, Error, flag off), TUI render test, and one CLI e2e
  test driving `shep fleet controller set --mode advisory` then `show`.

## Risk Mitigation

| Risk | Mitigation |
| --- | --- |
| Controller starves or stalls the queue | Ordering bounds enforced in pure code; holds capped by `holdMaxMinutes`; no plan means FIFO |
| Model answer loosens safety | Action vocabulary contains only tightening or user-equivalent actions; validation against candidate set; architecture test on injected dependencies |
| Decision applied to a changed world | Fingerprint re-observation before apply (spec 141 pattern); plan entries for ids no longer queued are ignored at drain time |
| Hot-path regression | Policy short-circuits on flag off; drain regression test asserts order and zero controller reads |
| Fights the user | Overrides recorded; lifted scopes need new failures to re-qualify; mode switch marks the decision Overridden |
| Spec 152 not landed | Hard dependency: implement 152 first. task-8 extends 152's `createFleetBreakerWatcher` tick and adds no timer of its own |
| Surfaces drift | One pure action builder consumed by web and TUI; CLI subcommands mirror the same list |
| Flag wiring silently incomplete | LESSONS checklist steps 1–11 are task-2 acceptance criteria; typecheck and settings round-trip test |
