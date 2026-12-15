## Technology Decisions

### 1. Where the breaker runs

**Chosen:** a dedicated `EvaluateFleetBreakerUseCase`, triggered by the worker right after it marks
a run failed (before the queue drain) and by a 60-second daemon watcher.

Current wiring, from the code:

| Writer of `AgentRunStatus.failed` | Process | Breaker sees it today |
| --------------------------------- | ------- | --------------------- |
| `recordRunFailure` (`worker-run-status.ts`) | detached worker | only on a later read |
| `feature-agent-worker.ts` (line ~756 path) | detached worker | only on a later read |
| `ReconcileAgentRunLivenessUseCase` (crash sweep) | daemon / CLI | only on a later read |
| `CreateFeatureUseCase`, `SpawnFeatureAgentUseCase`, `ResumeFeatureUseCase` spawn failures | CLI / web | only on a later read |

The worker also calls `drainCapacityQueueAfterFailure` right after marking the run failed, so a
failure admits the next queued feature before anything judges. Ordering the evaluator before the
drain means that, once a trip parks the queue, `AdmitQueuedFeaturesUseCase` (which already honours
`queuePaused`) admits nothing.

Rejected: keeping it in the read, daemon-only, NotificationWatcher hook, lifecycle hook. Reasons are
listed in `decisions`.

### 2. Exactly-once trip recording

**Chosen:** a guarded single-statement UPDATE behind `ISettingsRepository.recordBreakerTrip`.

```sql
UPDATE settings
   SET workflow_breaker_trip = :tripJson,              -- {trippedAt, reason, trigger}
       -- only when auto-pause is on; never re-stamps a pause already in force:
       workflow_queue_pause  = COALESCE(workflow_queue_pause, :pauseJson)
 WHERE id = :id
   AND workflow_breaker_acknowledged_at IS :judgedAck  -- nobody resumed since we read
   AND (workflow_breaker_trip IS NULL
        OR (workflow_breaker_acknowledged_at IS NOT NULL
            AND json_extract(workflow_breaker_trip, '$.trippedAt')
                <= workflow_breaker_acknowledged_at))
```

`changes === 1` means this caller recorded the trip and announces it. Any other caller, or a caller
that read before a resume, gets `false` and does nothing. `COALESCE` keeps a manual
`shep fleet pause`'s original `pausedAt` and reason, the same rule `SetFleetQueuePauseUseCase`
enforces today. The trip is one JSON column, mirroring how `workflow_queue_pause` is already
stored (`buildQueuePauseFromRow`). Both timestamps are written by `serializeIsoLike` as ISO-8601
UTC strings, so comparing them as text is ordering-correct. A repository integration test pins
this.

Resume is unchanged: `SetFleetQueuePauseUseCase` stamps `breakerAcknowledgedAt = now`. That both
scopes the metrics to later runs and closes the recorded trip (`trippedAt <= acknowledgedAt`), so
no new "clear" path is needed.

### 3. Auto-pause default

**Chosen:** default `true`. NULL resolves to the default and an explicit 0 is respected. This needs
no migration, which is exactly what migration 172's NULL-vs-0 design allowed for. The TypeSpec doc
and the mapper comment are updated. Migration 172 is immutable and is not edited.

### 4. Announcing a trip

**Chosen:** `NotificationEventType.FleetBreakerTripped` with a default-on per-event toggle and a
`fleet.breaker.tripped` telemetry event (`trigger`, `source`, `autoPaused`). An inbox question was
rejected because nothing would close it.

## Library Analysis

No new libraries. Everything uses the existing stack: tsyringe, better-sqlite3, umzug and
`IntervalTask`.

## Security Considerations

- The telemetry event carries only enum values and a boolean. It never includes run ids, feature
  names, repository paths or the reason text (`TelemetryEventPropertyMap` enforces this at
  compile time).
- Notification messages reuse the breaker reason (counts and thresholds only) and the feature
  name, the same content `AgentFailed` already sends through the same channels.
- No new HTTP surface and no new privileged action. The evaluator can only park the queue, never
  release it.

## Performance Implications

- The read gets cheaper: no settings write per dashboard render or SSE event.
- Daemon: two indexed aggregate queries plus one settings read per minute.
- Worker: the same queries once per failed run, which is rare and bounded by run count.
- The guarded UPDATE is a single statement, so it holds no transaction across awaits and adds
  no SQLITE_BUSY window beyond the existing settings writes.
