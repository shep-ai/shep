## Summary

The breaker gets a single automatic writer, `EvaluateFleetBreakerUseCase`, guarded by a
compare-and-set settings write. It is triggered by the failing worker before that worker hands
its slot away, and by a 60-second daemon tick. The overview read becomes pure. Auto-pause ships
on, every surface shows the recorded trip, and only a human can release or acknowledge it.

## Acceptance Checklist

- [ ] With no reads at all, four consecutive failures park the queue before the next queued feature is admitted
- [ ] Daemon tick catches failures written by other processes within 60 seconds
- [ ] `GetFleetOverviewUseCase` never writes
- [ ] Exactly one trip record and one notification under concurrent evaluators; a user's resume is never undone
- [ ] Auto-pause defaults on for never-chosen installs; explicit off respected; settable from CLI and web
- [ ] CLI, web and TUI all show the trip and can release/acknowledge it
- [ ] Nine locales, stories, docs and telemetry table updated
- [ ] validate, unit, integration, build and storybook build all green

## Implementation notes (deviations from the plan)

- **Trip delivery from workers (task-9):** a detached worker's notification reaches no listener
  (desktop notifications were removed; WhatsApp needs a feature thread). The daemon's breaker
  tick announces any open trip it did not record, once per trip. WhatsApp is left out of the
  trip with an explanatory comment.
- **Undefined toggle (task-9):** `notify()` keeps its existing rule (only `true` emits). The
  toggle can never be undefined in practice: the column is `NOT NULL DEFAULT 1`, the mapper
  reads `!== 0`, and the defaults factory sets it — so no generic change to the filter was made.
- **Settings repository (task-3):** `update()` never writes `workflow_breaker_trip`; only the
  guarded `recordBreakerTrip` and `initialize()` do, so a stale whole-row update cannot erase a
  trip. Five columns the mapper wrote but the SQL dropped (`notif_evt_workflow_*`,
  `exploration_max_iterations`, `feature_flag_scheduled_workflows`) were fixed along the way and
  a column-coverage test now pins mapper and SQL together. Shared test doubles were extracted for
  `ISettingsRepository` and `IFleetRepository`.
- **Web (task-11):** the auto-pause switch lives on the live settings page
  (`settings-page-client.tsx`); `workflow-settings-section.tsx` is not mounted anywhere. The
  fleet bar's new strings follow that component family's existing English-only labels; the
  settings and notification strings are in all nine locales.
- **CLI (task-10):** relative times now share `src/presentation/cli/ui/relative-time.ts` (the
  third copy would otherwise have been added). The effective auto-pause value appears in
  `shep settings show` under **Fleet Breaker**.
- **Integration (task-13):** the end-to-end test wires the real SQLite repositories and real use
  cases by hand, like `parallel-feature-limit.test.ts`, rather than booting the full container;
  DI resolution of the evaluator is covered by `fleet-registrations.test.ts`.
