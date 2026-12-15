## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Architecture Overview

```
            ┌──────────────── triggers ────────────────┐
 detached worker                                daemon / shep ui
 recordRunFailure ─┐                       createFleetBreakerWatcher (60s IntervalTask)
   1. finishRun(failed)                                 │
   2. evaluateBreaker(Worker) ◄── BEFORE ──┐             │ evaluate(Daemon)
   3. drainCapacityQueue                   │             ▼
                   └───────────────► EvaluateFleetBreakerUseCase (application, fleet-wide)
                                       │  settingsRepo.load()
                                       │  fleetRepo.getConsecutiveFailures / getRollingFailureRate
                                       │  judgeFleetBreaker(metrics, policy)   ◄── domain/shared/fleet-breaker.ts
                                       │  if tripped && !isBreakerTripOpen(settings):
                                       │     won = settingsRepo.recordBreakerTrip(trip, pause?, judgedAck)
                                       │     if won: notify(FleetBreakerTripped) + telemetry
                                       ▼
                           settings.workflow.breakerTrip / queuePaused (guarded single UPDATE)
                                       │
           AdmitQueuedFeaturesUseCase honours queuePaused ──► nothing admitted

 reads (pure):  GetFleetOverviewUseCase ── judgeFleetBreaker (live) + breakerTrip + queuePaused
                  ├─ web fleet-data.ts → fleet-status-bar (TRIPPED since …, Resume / Acknowledge)
                  ├─ shep fleet status
                  └─ TUI console snapshot → console-render
 release (only human): SetFleetQueuePauseUseCase({paused:false}) stamps breakerAcknowledgedAt,
                  which scopes metrics to later runs AND closes the recorded trip.
```

### Clean Architecture layering

| Layer | Owns |
| ----- | ---- |
| Domain | `judgeFleetBreaker` and the trip rules in `domain/shared/fleet-breaker.ts` — pure, no I/O |
| Application | `EvaluateFleetBreakerUseCase` (the only automatic writer) and the now side-effect-free `GetFleetOverviewUseCase`; they reach storage, notifications and telemetry only through ports (`ISettingsRepository`, `IFleetRepository`, `ITelemetry`) injected by token |
| Infrastructure | the guarded `recordBreakerTrip` UPDATE, migration, mapper, and the daemon's `createFleetBreakerWatcher` interval task |
| Presentation | CLI, web and TUI only render the overview and call `SetFleetQueuePauseUseCase`; no breaker logic lives in a command or component |

## Implementation Strategy

**MANDATORY TDD**: every phase with executable code follows RED → GREEN → REFACTOR. The cycles
are listed per task in tasks.yaml.

1. **Foundation first.** The TypeSpec additions come first because they are compile-time
   contracts: `EVENT_TYPE_TO_CONFIG_KEY` and the telemetry property map are total, so the new
   members surface every place that must change. Next, the pure `judgeFleetBreaker` is lifted
   out of the overview *unchanged in behaviour*. The existing `get-fleet-overview` tests stay
   green against it, which proves the extraction. Then come persistence (migration, mapper
   round-trip, the guarded `recordBreakerTrip`) and the `getLatestFailure` query. The
   concurrency guarantees live in SQL, so they are proven by integration tests against a real
   SQLite file, not by mocks.
2. **Core.** `EvaluateFleetBreakerUseCase` composes the foundation pieces. The overview then
   loses its write path in the same phase, so there is never a build where neither a read nor
   an evaluator can trip the breaker.
   `SetFleetQueuePauseUseCase` learns one thing: resuming also acknowledges an open trip when
   the queue is not paused. Without that, a trip recorded with auto-pause off could never be
   acknowledged, so it could never be announced again.
3. **Triggers.** These are independent and can run in parallel. The worker change is an
   ordering change inside `recordRunFailure`, plus the second `drainCapacityQueueAfterFailure`
   call site. The daemon change is one more `IntervalTask` in `startBackgroundSync`. Neither
   sits behind a feature flag: the breaker is core safety and keeps its existing
   `enabled: true` policy.
4. **Surfaces.** These are independent and can run in parallel. Every surface shows the same
   recorded trip (parity), and every new string lands in all nine locales in the same commit.
5. **Closure.** An integration test drives the whole loop with no read at all: four failed runs
   go through `recordRunFailure`, and the queue ends parked with exactly one notification. Docs
   and the 111 follow-up note are updated last, from the shipped behaviour.

The auto-pause default flip is deliberately part of the domain task (task-2), not a separate
toggle commit. `resolveCircuitBreakerSettings` is the single place the default is applied, and
its tests pin NULL → on and explicit false → off.

## Files to Create/Modify

### New Files

| File | Purpose |
| ---- | ------- |
| `packages/core/src/domain/shared/fleet-breaker.ts` | `judgeFleetBreaker`, `resolveCircuitBreakerSettings`, `isBreakerTripOpen`, breaker constants |
| `packages/core/src/application/use-cases/fleet/evaluate-fleet-breaker.use-case.ts` | Fleet-wide evaluator; the only automatic writer of a trip |
| `packages/core/src/infrastructure/persistence/sqlite/migrations/177-add-fleet-breaker-trip.ts` | `workflow_breaker_trip` (JSON) + `notif_evt_fleet_breaker_tripped` columns |
| `packages/core/src/infrastructure/services/scheduling/fleet-breaker-watcher.ts` | 60s `IntervalTask` factory |
| `tests/integration/application/fleet/fleet-breaker-autonomy.test.ts` | Read-free end-to-end proof |

### Modified Files

| File | Changes |
| ---- | ------- |
| `get-fleet-overview.use-case.ts` | Drop `SetFleetQueuePauseUseCase` dependency and `pauseQueueIfConfigured`; delegate judgement to domain; report `breakerTrip` |
| `set-fleet-queue-pause.use-case.ts` | Resume also acknowledges an open trip when not paused |
| `settings.repository.interface.ts` / `sqlite-settings.repository.ts` | `recordBreakerTrip(...)`: guarded single UPDATE returning whether it landed |
| `fleet-repository.interface.ts` / `sqlite-fleet.repository.ts` | `getLatestFailure(window, since)` for the notification link |
| `settings.mapper.ts` | Round-trip `breakerTrip` and `fleetBreakerTripped`; comment on the new NULL default |
| `worker-run-status.ts` / `feature-agent-worker.ts` | `evaluateBreaker` runs before the capacity drain on both failure paths |
| `background-sync.ts` | Start/stop the breaker watcher |
| `notification.service.ts` | Map the new event to its config key |
| CLI `fleet/status`, `settings/workflow` | Trip time; `--breaker-auto-pause` / `--no-breaker-auto-pause` |
| Web `fleet-status-bar`, workflow + notification settings sections (+ stories) | Trip time, Acknowledge action, two toggles |
| TUI `console-render.ts`, `feature-console-view.ts` | Trip time; release confirm also offered for an open, unpaused trip |

## Testing Strategy (TDD: Tests FIRST)

### Unit Tests

- `judgeFleetBreaker`: consecutive threshold, rate threshold with min sample, disabled policy,
  and reason strings unchanged from today.
- `resolveCircuitBreakerSettings`: NULL resolves to on, explicit false stays off, explicit true
  stays on.
- `EvaluateFleetBreakerUseCase`, with in-memory doubles for the repositories, notification
  service and telemetry: no trip means no write. A trip with an open record means no write.
  Winning the write gives one notify and one telemetry event. Losing it gives neither. With
  auto-pause off, the trip is recorded without a pause. A disabled policy is a no-op. A
  repository error is swallowed and reported, so a worker's failure path never throws.
- `GetFleetOverviewUseCase`: never calls `update` or `recordBreakerTrip`; still reports the
  live trip; reports `breakerTrip` only after the last acknowledgement.
- `recordRunFailure`: call order `finishRun` → `evaluateBreaker` → `drainCapacityQueue`. An
  `evaluateBreaker` failure still drains. Not evaluated when another process already finished
  the run (`marked === false`).
- Watcher: runs on its tick, never stacks, and its errors go to `onError`.
- Presentation: CLI output, status bar states, settings toggles round-trip, TUI render lines.

### Integration Tests

- Migration 177 is idempotent and adds both columns. Existing rows keep NULL.
- `recordBreakerTrip` against real SQLite:
  - Two concurrent callers produce one `true`.
  - A caller with a stale acknowledgement gets `false` and leaves a resumed queue unpaused.
  - An existing manual pause keeps its `pausedAt` and reason.
  - ISO text comparison orders correctly across a millisecond boundary.
- `getLatestFailure` is scoped by the acknowledgement window.
- End-to-end: four `recordRunFailure` calls with no reads leave the queue paused, record one
  trip and send one notification. A fifth queued feature is not admitted. `SetFleetQueuePause`
  resume clears the pause and closes the trip.

### E2E Tests

No new Playwright suite: the end-to-end behaviour is a background loop with no UI trigger. It is
proven by the integration test above. Web surface changes are covered by component tests and
Storybook stories, which `pnpm build:storybook` validates.

## Risk Mitigation

| Risk | Mitigation |
| ---- | ---------- |
| Auto-pause on by default parks fleets that used to keep running | The trip is announced with a default-on notification; every surface shows TRIPPED with a one-click Resume/Acknowledge; an explicit `--no-breaker-auto-pause` is respected; thresholds and min sample size are unchanged |
| Evaluator races a user's resume and re-parks the queue | Guarded UPDATE requires the acknowledgement it judged against; integration test pins it |
| Worker failure path gets slower or throws | Evaluator is best-effort (errors logged, never thrown), two indexed queries; ordering test asserts the drain still runs |
| Duplicate notifications from daemon + `shep ui` + workers | Only the caller whose guarded write landed announces |
| A detached worker wins the write, so its in-process notification reaches no listener | The daemon tick announces a trip it did not record, once per trip; the persistent TRIPPED/PAUSED state also shows on every surface's next read |
| Migration number collides with a sibling spec (153/154/155) landing first | Renumber at implementation time; the migration's name, not its number, is what tests reference |
| Scoped status read used to be the only "no-park" guard | Evaluator has no repository scope parameter at all; the overview keeps its scoped report-only behaviour |
