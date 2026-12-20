## Problem Statement

Shep can see its whole fleet — `GetFleetOverviewUseCase` aggregates health and the breaker,
`ListFleetTriageItemsUseCase` lists every exception, `FeatureCapacityService.snapshot()` shows the
queue — but nothing *acts* on that view except a person. Every present-tense, fleet-wide decision
is either fixed configuration or a human lever:

- **Admission is strictly FIFO.** `AdmitQueuedFeaturesUseCase` drains
  `IFeatureRepository.listQueued()`, which is `ORDER BY queued_at ASC`. An urgent bug fix queued
  one minute after five exploratory features waits for all five.
- **The only brake is global.** The circuit breaker parks the whole admission queue, and
  `GetFleetOverviewUseCase.pauseQueueIfConfigured` deliberately refuses to pause from a scoped read
  because "one repo's failures would stop work in every other repo". There is no finer lever: an
  agent type that keeps crashing, or one repository whose toolchain is broken, keeps being handed
  slots until the global breaker trips and stops everything.
- **Retry is manual.** `RetryFailedFleetFeaturesUseCase` restarts crashed runs, but only when a
  person runs `shep fleet retry --failed` or clicks Retry.

The VSM assessment scores S3 as `C(P)`: the primitives exist, but no first-party actor consumes the
whole-fleet view and owns fleet-wide resource and commitment decisions. This feature supplies that
actor, bounded tightly enough that turning it on can never make the fleet less safe than it is with
it off.

## Decision rights (what the controller owns, and what it never touches)

| Decision | Controller may | Controller may never |
| --- | --- | --- |
| Admission order | Reorder the capacity queue within a displacement bound and a maximum wait | Skip the dependency gate, admit while paused, exceed the slot limit, starve a feature |
| Scoped hold | Park one agent type or one repository that is a deterministic candidate, for a bounded time | Park the whole fleet, hold a scope the user lifted (until new failures), extend a hold past its cap |
| Retry | Retry deterministic candidates (resumable crashed runs) within a per-tick and per-feature budget | Retry while the queue is paused or the breaker is tripped, retry a feature the user stopped |
| Limits | Read them | Raise `maxParallelFeatures`, resume a breaker or user pause, change guardrails or approvals |

## Modes

Mirrors the supervisor's trust contract (spec 093): the user picks how much the controller may do.

| Mode | Behaviour |
| --- | --- |
| Flag off | Byte-identical to today. No tick work, no table reads on the admission path, no UI. |
| `Advisory` (default when the flag is on) | Decisions are computed and recorded as **Proposed** with rationale and shown on every fleet surface. Nothing is enforced; the user can apply a proposal with one action. |
| `Autonomous` | Valid decisions are enforced immediately and recorded as **Applied**. The user can lift a hold, discard the admission plan or switch modes at any time, and the controller respects that override. |

## Closure path

Fleet tick (spec 152's fleet loop; queue events only re-apply the current plan) →
`ObserveFleetForControlUseCase` builds the evidence snapshot and fingerprint →
pure domain policy (`fleet-control-bounds.ts`) computes candidate holds, candidate retries and the
admission bounds → if there are no candidates and the queue has fewer than two items, record
`NoAction` without a model call → otherwise `IStructuredAgentCaller` (tools off, MCP off, one turn,
bounded timeout, agent type from settings) answers with a schema-validated choice →
`validateControlAnswer` rejects anything outside the candidate set or bounds → the evidence is
re-observed and the fingerprint compared (mismatch ⇒ `Stale`) → the decision is recorded and, in
Autonomous mode, enforced: the admission plan is stored and read by `AdmitQueuedFeaturesUseCase`
through the pure `orderAdmission()` function, holds are written to `fleet_admission_holds` and
honoured by the drain, retries go through the existing `RetryFailedFleetFeaturesUseCase` →
subsequent drains, holds and retries change which S1 workcells run next.

## Success Criteria

- [ ] With the `fleetController` flag off, admission order, retry and pause behaviour are unchanged
      and the controller performs no database reads on the drain path (asserted by test).
- [ ] In Autonomous mode, a queued feature whose value hint ranks higher is admitted before older
      features, but no feature is ever displaced more than `maxPositionShift` places behind its FIFO
      position, and any feature that has waited longer than `maxQueueWaitMinutes` is admitted first.
- [ ] An agent type (or repository) with failures at or above the hold thresholds becomes a
      candidate; when the model chooses to hold it, queued features of that scope stay queued while
      other features are admitted, and the hold expires on its own by `holdMaxMinutes`.
- [ ] Lifting a hold (CLI, web or TUI) releases the scope at once and the controller does not
      re-hold the same scope until a failure newer than the lift is observed.
- [ ] The controller never calls `SetFleetQueuePauseUseCase` with `paused: false`, never writes
      `maxParallelFeatures`, and never retries while the queue is paused (asserted by tests).
- [ ] Invalid, out-of-bounds, timed-out or stale model answers enforce nothing, record the reason,
      and admission continues FIFO.
- [ ] Every decision (Proposed, Applied, Stale, Rejected, Failed, Overridden, Expired) is stored with
      rationale and is visible through `shep fleet controller`, the web fleet drawer and the TUI
      feature console, each offering the same actions (set mode, apply proposal, lift hold, clear
      plan).
- [ ] When specs 153 or 154 are off or absent, their inputs are omitted from the evidence and the
      controller still works.

## Affected Areas

| Area | Impact | Reasoning |
| --- | --- | --- |
| `tsp/` domain models | High | New `FleetControllerPolicy`, `FleetControlDecision`, `FleetAdmissionHold` entities and four enums; `fleetController` feature flag |
| `domain/shared/` | High | Pure bounds, admission-order and answer-validation rules |
| `application/use-cases/fleet/` | High | Observe, decide, enforce, manage and override use cases |
| `application/use-cases/features/capacity/admit-queued-features.use-case.ts` | Medium | Drain reads the plan and holds through one injected policy; FIFO stays the fallback |
| `application/ports/output/repositories/` | Medium | `IFleetControlRepository`; `IFleetRepository` gains scoped failure statistics |
| `infrastructure/persistence/sqlite/` | Medium | One migration for three tables plus the flag column; repository and mapper |
| `src/presentation/cli/commands/background-sync.ts` | Medium | Controller runs after the breaker on spec 152's fleet tick |
| `src/presentation/cli/commands/fleet/` | Medium | New `shep fleet controller` command group |
| `src/presentation/web/components/fleet/` | Medium | Controller section in the fleet drawer, status-bar badge, server actions, stories |
| `src/presentation/tui/feature-console/` | Low | Controller line, holds and lift action |
| `translations/*` (9 locales) | Low | New strings in every locale |
| `docs/architecture/` | Low | New `fleet-controller.md`; `supervision.md` and spec 111 docs cross-link |

## Dependencies

- **152-fleet-breaker-autonomy** (hard): supplies the daemon fleet tick and failure-transition
  trigger the controller runs on, and guarantees the breaker is evaluated *before* the controller
  in the same tick. Implement 152 first: the controller runs inside 152's
  `createFleetBreakerWatcher` 60-second tick, right after `EvaluateFleetBreakerUseCase`; it adds
  no timer of its own.
- **153-closed-learning-loops** (soft): calibrated actual-versus-estimated hours become an
  evidence field. Omitted when the `outcomes` flag is off or no calibration exists.
- **154-independent-approval-audit** (soft): per-agent-type audit disagreement rate becomes an
  evidence field for hold candidates. Omitted when 154 is off or absent.
- **110-max-parallel-features / 111-fleet-control-plane** (existing): capacity service, queue,
  breaker, triage and retry use cases are reused unchanged as enforcement mechanisms.
- **141-agent-owned-conflict-coordination** (pattern): observe → bounded model choice → re-observe
  with fingerprint → enforce through existing use case.

## Out of Scope

- Changing the global breaker, resuming any pause, or editing concurrency limits.
- Preempting or stopping running agents; the controller governs admission only.
- Approving or rejecting gates (that is the supervisor, spec 093, and guardrails, spec 111).
- Creating, deleting or reprioritising work items or opportunities.
- Adding a Feature→Opportunity column; value hints are resolved through the existing
  Investigation→WorkItem→Opportunity links only.
- Cross-machine fleets; the controller governs one Shep installation.

## Size Estimate

**L** — three new persisted entities, a pure policy module, five use cases, a change on the hot
admission path, a new flag with the full wiring checklist, and three presentation surfaces with
parity and i18n. No new libraries and no new agent infrastructure; the decision pattern is proven
by spec 141.
