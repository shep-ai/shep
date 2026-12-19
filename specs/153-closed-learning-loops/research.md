## Status

- **Phase:** Research
- **Updated:** 2026-12-15

## Technology Decisions

### 1. Read-time calibration

**Options considered:**
1. Rewrite stored estimates when outcomes are judged
2. Persist a refreshed calibrated column
3. Compute at read time from the space's outcomes

**Decision:** 3. `calibrate()` already does the counting; it gains a
per-source breakdown, and a new pure `estimateCalibration()` turns that into
bounded factors. One application helper (`loadSpaceCalibration`) loads a
space's outcomes with their opportunities and is shared by the outcomes
list, the board and opportunity show — so the panel's numbers and the
board's numbers cannot disagree.

### 2. What changes

`scoreOpportunity` takes an optional calibration. `ScoredOpportunity` gains
an `estimate` block with raw and calibrated hours and confidence; `score`,
`rankOpportunities` tie-breaks and `drawLine` use the calibrated values;
`OpportunityLine` gains `rawUsedHours`. Without a calibration every function
returns exactly today's result (covered by an equality test).

### 3. Regression handling

`CheckHarnessRegressionUseCase` is idempotent and runs per recorded outcome.
It reuses the comparison the history uses, extracted to one helper so the
badge and the action cannot disagree. Decision tree for the run's version:
not Adopted → nothing; not Regressed → settle any pending regression
question as Recovered; kept → nothing; `canAutoRollback` → roll back with a
reason and record telemetry; else file one HarnessRegression decision unless
one is pending.

`POLICY_ACTOR` moves from the adopt use case into
`domain/harness-learning/adoption-policy.ts` because the domain rule needs it.

## Library Analysis

No new libraries; existing stack only.

## Security Considerations

- Automatic rollback can only move to a version that was adopted before
  (the parent) or to the base harness; it can never introduce new
  components, so the spec 150 scan and "scripts and hooks need a person"
  rules are not weakened.
- Telemetry for a regression carries only `origin` and `autoRolledBack`;
  no paths, ids or metrics values.
- The inbox decision text is built from numbers and the version's origin,
  never from harness file content.

## Performance Implications

- Board: one extra `IOutcomeRepository.list({ spaceId })` plus a lookup of
  those outcomes' opportunities (bounded by shipped opportunities of the
  space). Negligible at today's volumes; the loader batches lookups.
- Regression check: two `listOutcomes` reads per finished run with an
  adopted version, in the worker after the run settles; never on the
  run's critical path and never throws.

## Open Questions

All questions resolved.
