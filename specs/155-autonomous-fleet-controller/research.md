## Status

- **Phase:** Research
- **Updated:** 2026-12-15

## Current behaviour (verified against main at b514e0d)

- `AdmitQueuedFeaturesUseCase.execute()` drains `featureRepo.listQueued()`, which is
  `ORDER BY queued_at ASC` (`sqlite-feature.repository.ts`). Admission is strict FIFO, skipping a
  feature whose parent has not landed without consuming its slot.
- The drain runs from lifecycle transitions, settings updates, feature deletion, agent stop and
  the worker's own completion (`feature-agent-worker.ts`). It refuses everything while
  `isPaused()`.
- `GetFleetOverviewUseCase` evaluates the breaker on read and refuses to pause from a
  repository-scoped read. Spec 152 moves the evaluation onto a daemon tick.
- `RetryFailedFleetFeaturesUseCase` accepts `featureIds`, retries only the `crash` triage
  category, and refuses once up front while paused.
- `IFleetRepository` exposes global or repository-scoped consecutive failures and rolling failure
  rate; nothing groups failures by agent type.
- `CoordinateFeatureConflictsUseCase` (spec 141) is the precedent for a flag-gated, agent-owned,
  fingerprint-revalidated decision.
- Features carry no work-item or opportunity id; `Investigation.featureId` and
  `Opportunity.workItemId` are the only existing links.

## Technology Decisions

See `decisions` above. Summary: reuse `IStructuredAgentCaller`; keep the plan in the decision
record and apply it through a pure `orderAdmission()` function; scoped holds in their own table;
policy in its own singleton table; model calls only on the fleet tick.

## Library Analysis

No new libraries. Uses the existing stack (tsyringe, better-sqlite3, umzug migrations, TypeSpec
codegen, Vitest, Storybook, Playwright).

## Security Considerations

- **Prompt injection.** Feature names, descriptions and failure reasons are user and agent
  authored. They enter the prompt as quoted data with a length cap; the answer is accepted only
  if every id and scope it names is in the deterministic candidate set, so injected text can at
  worst choose among actions that are already safe.
- **No privilege growth.** The controller's enforcement use case depends only on the holds/plan
  store and `RetryFailedFleetFeaturesUseCase`. It does not inject `SetFleetQueuePauseUseCase`,
  `UpdateSettingsUseCase` or approval use cases, and an architecture test locks that in.
- **Telemetry.** One content-free event (`fleet_controller_decision`: kind, status, mode, counts).
  No ids, names, paths or rationale, per docs/telemetry.md.

## Performance Implications

- Flag off: one settings read for the flag check; no controller table queries and the queue is
  returned in its original FIFO order.
- Flag on: the drain adds one indexed read of the active plan and active holds per drain, and the
  ordering is O(n log n) over the queue (tens of items).
- One model call per tick at most, never on the drain path; bounded by timeout.
- Scoped failure statistics use the existing agent_runs indexes from migration 143; the query is
  one GROUP BY over the breaker's window.
