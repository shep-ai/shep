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
