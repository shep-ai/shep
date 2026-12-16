## Summary

Bounded, agent-owned whole-fleet control (VSM S3) — 13 tasks across 7 phases. The safety core
(bounds, ordering, validation) is pure and tested first; the only hot-path change is one injected
policy in the capacity drain, regression-locked to FIFO when the flag is off.

## Implementation Deviations

- Evidence: spec 154's summary has no per-agent-type breakdown, so the controller reads the
  fleet-wide audit disagreement rate. Calibrated estimates (spec 153) enter as each queued
  feature's opportunity score from the board, not as a separate evidence field.
- Value hints need `IInvestigationRepository.findByFeatureId` (new port method).
- The shared action list lives in core (`fleet-controller-actions.ts`, enum
  `FleetControllerAction`, `ManageFleetControllerUseCase.perform`), not in a web component, so the
  TUI does not import web code. A `FleetControllerTickOutcome` enum names how a tick ended.
- Decisions also store the hold scope/target/minutes and `retryAgentRunIds`; proposals expire
  like a plan (2 x `minDecisionIntervalMinutes`).
- The post-decision drain runs inside `RunFleetControllerUseCase`, not in background-sync.
- Refactors before extending: the breaker metric queries moved out of
  `sqlite-fleet.repository.ts` into `FleetMetricsQueries`; the triage drawer's two confirmation
  dialogs became `FleetConfirmDialog` before the drawer gained a controller slot.
- Web: the controller badge renders beside the fleet bar (in `FleetControl`), not inside the
  321-line `fleet-status-bar.tsx`.
- TUI: an overlay opened with `m` or the command palette instead of a banner line; the console's
  help pane already fills a 24-row terminal, so the entry lives in the palette.

## Acceptance Checklist

Before marking feature complete:

- [x] All tasks completed
- [x] Flag off is byte-identical (drain order and zero controller reads asserted)
- [x] Controller cannot resume pauses, change limits or approve gates (architecture test)
- [x] Starvation bounds and hold caps proven by domain tests
- [x] CLI, web and TUI offer the same actions
- [x] All nine locales updated
- [x] Local CI sequence green and spec validator passes
