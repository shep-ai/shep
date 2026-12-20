## Problem Statement

The fleet circuit breaker exists to protect a fleet nobody is watching, but today it only
runs when somebody looks at the fleet.

- Evaluation and the auto-pause write live inside `GetFleetOverviewUseCase.execute`, a read.
  Its only callers are the web fleet data action (`fleet-data.ts`), `shep fleet status` and
  the TUI feature console snapshot. With no dashboard open and no CLI status call, the
  breaker never evaluates, no matter how many runs fail — exactly the "tripped while the user
  was asleep" case `SetFleetQueuePauseUseCase` was written for.
- A failed run frees its parallel-feature slot, and `recordRunFailure` immediately drains the
  capacity queue (`drainCapacityQueueAfterFailure`). So each failure admits the next queued
  feature into the same failing conditions before the breaker has had any chance to judge.
- `autoPauseQueue` ships off (`DEFAULT_CIRCUIT_BREAKER_SETTINGS`). Its own TypeSpec doc says it
  stays off "until the web dashboard can both show a pause and release it". That surface now
  exists (`resume-fleet-queue.ts`, `fleet-control.tsx`, `fleet-status-bar.tsx`), but the
  default was never flipped, and no CLI or web setting lets a user choose.
- A trip is never announced. It shows up only as a line in whatever view caused the read.
- A side effect inside a "get" use case also makes reads non-idempotent and racy: every
  dashboard render and SSE event can write settings.

## Scope

1. **Pure judgement in domain.** `judgeFleetBreaker(metrics, policy)` and
   `resolveCircuitBreakerSettings` move to `domain/shared/fleet-breaker.ts`. Both the read
   and the new evaluator call this one implementation.
2. **`EvaluateFleetBreakerUseCase`** (application, fleet-wide only) loads the policy and the
   acknowledgement-scoped metrics, judges, and when the breaker is tripped and no trip is
   recorded since the last acknowledgement, records the trip through one guarded
   `ISettingsRepository.recordBreakerTrip` write. That write also parks the queue when
   auto-pause is on. Only the caller whose guarded write lands announces the trip: one
   `FleetBreakerTripped` notification and one `fleet.breaker.tripped` telemetry event.
3. **Triggers.**
   - The feature-agent worker evaluates right after it marks a run failed, and *before* it
     drains the capacity queue. Both failure paths are covered: `recordRunFailure`, and the
     direct `drainCapacityQueueAfterFailure` call in `feature-agent-worker.ts`.
   - The daemon and `shep ui` run the evaluator every 60 seconds (`createFleetBreakerWatcher`
     in `startBackgroundSync`). This catches failures written by other processes, such as
     the liveness crash sweep, Stop, and resume claims.
4. **Side-effect-free read.** `GetFleetOverviewUseCase` no longer writes. It still reports the
   live trip status and reason, plus the recorded trip (`breakerTrip`) so every surface can
   show when the trip happened.
5. **Auto-pause on by default.** `DEFAULT_CIRCUIT_BREAKER_SETTINGS.autoPauseQueue` becomes
   `true`. Rows that never chose (NULL) get the new default; an explicit `0` is respected. The
   setting is exposed on every settings surface:
   `shep settings workflow --breaker-auto-pause / --no-breaker-auto-pause`, and a toggle in
   the web Workflow settings section.
6. **The breaker still never resumes.** `shep fleet resume`, the web status bar's Resume
   button and the TUI release-queue confirm stay the only way to clear a pause. Resuming
   stamps `breakerAcknowledgedAt` as it does today, which also closes the recorded trip. When
   auto-pause is off, the same lever (shown as "Acknowledge" on web and TUI) acknowledges an
   open trip without a pause. Otherwise that trip could never be acknowledged, and the breaker
   could never announce a later one.

## Success Criteria

- [ ] With no web, CLI or TUI read happening, a fourth consecutive failed run in the window
      trips the breaker. The trip is recorded within the same worker process, before the
      failed run's slot admits another queued feature.
- [ ] The daemon tick trips the breaker within 60 seconds for failures that no worker
      evaluated, for example runs marked failed by the liveness sweep.
- [ ] `GetFleetOverviewUseCase` performs no write (asserted by a test with a settings
      repository double whose `update` and `recordBreakerTrip` must not be called), and still
      reports `circuitBreakerTripped`, `circuitBreakerReason` and `queuePaused`.
- [ ] Concurrent evaluators (two workers plus the daemon) record exactly one trip and send
      exactly one notification. A user's resume racing an evaluator is never undone by it:
      the evaluator's write is guarded by the acknowledgement it judged against.
- [ ] A fresh install and an install whose `workflow_circuit_breaker_auto_pause_queue` is NULL
      auto-pause on trip. An install with explicit `0` does not. CLI and web can change the
      setting, and both read back the same value.
- [ ] Scoped reads (`shep fleet status --repo`) still never park the fleet. The evaluator is
      fleet-wide only.
- [ ] Every surface shows the recorded trip time and reason: web status bar, `shep fleet
      status` and the TUI console status. Storybook stories cover the tripped-and-paused and
      tripped-not-paused states.
- [ ] `pnpm validate`, `pnpm test:unit`, `pnpm test:int` and `pnpm build` pass. The
      translation completeness test passes for all nine locales.

## Affected Areas

| Area | Impact | Reasoning |
| ---- | ------ | --------- |
| `tsp/domain/entities/settings.tsp`, `fleet-overview.tsp`, `tsp/common/enums/` | Medium | New `FleetBreakerTrip` model on `WorkflowConfig` and `FleetOverview`; `FleetBreakerTrigger`, `BreakerEvaluationSource` enums; `NotificationEventType.FleetBreakerTripped`; `NotificationEventConfig.fleetBreakerTripped`; telemetry event; flipped auto-pause doc |
| `domain/shared/fleet-breaker.ts` (new) | Medium | Pure judgement + policy resolution shared by read and evaluator |
| `application/use-cases/fleet/` | High | New `EvaluateFleetBreakerUseCase`; `GetFleetOverviewUseCase` loses its write path |
| `ISettingsRepository` + `SQLiteSettingsRepository` | Medium | New guarded `recordBreakerTrip` single-statement UPDATE |
| `IFleetRepository` + `SQLiteFleetRepository` | Low | `getLatestFailure` for the notification's run/feature link |
| Settings migration + mapper | Medium | Migration 177 adds trip columns + notification toggle column; mapper read/write; NULL default semantics |
| Feature-agent worker (`worker-run-status.ts`, `feature-agent-worker.ts`) | Medium | Evaluate before draining the capacity queue on failure |
| Daemon background sync | Low | One more `IntervalTask` watcher |
| Notifications + telemetry | Low | Total `Record` mapping entry, per-event toggle, typed property map |
| CLI (`fleet status`, `settings workflow`) | Low | Show recorded trip; expose auto-pause |
| Web (`fleet-status-bar`, workflow + notification settings sections) | Low | Show trip time; two toggles; stories |
| TUI (`console-render.ts`) | Low | Show trip time next to TRIPPED |
| `translations/*/` (9 locales) | Low | New CLI option, web labels, TUI label |
| Docs (`docs/cli/commands.md`, `docs/tui/architecture.md`, `docs/telemetry.md`, `specs/111` follow-up note) | Low | Behaviour change is user-visible |

## Dependencies

- Builds on 110-max-parallel-features (admission queue, `queuePaused`) and 111-fleet-control-plane
  (breaker metrics, acknowledgement, web resume).
- 155-autonomous-fleet-controller depends on this spec: the controller consumes the recorded trip
  and the side-effect-free overview, and must not race a breaker that only fires on reads.
- Independent of 153 and 154.

## Out of Scope

- User-configurable thresholds (`consecutiveFailureThreshold`, `failureRateThresholdPercent`).
  These stay tracked in 111's tasks; this spec does not half-wire them.
- Automatic resume of any kind.
- Per-repository pauses. The pause stays global, so scoped evaluation stays report-only.
- Reprioritising or cancelling running work. That is 155.

## Size Estimate

**M** - One new use case, one pure domain module, one guarded repository write, one migration,
two trigger wirings, and small additions across three presentation surfaces plus nine locales.
There is no new subsystem; most of the risk is in concurrency and default semantics, and both are
covered by focused tests.
