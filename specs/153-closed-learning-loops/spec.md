## Problem Statement

Shep has two loops that observe how its own predictions and adaptations
turn out, and neither closes:

1. **Outcome calibration is display-only.** `calibrate()`
   (`domain/shared/outcomes.ts`) computes how far actual review hours ran
   over estimates (`hoursRatio`) and how many shipped opportunities were
   Solved. Its only consumer is `ManageOutcomesUseCase.list`, which hands it
   to the Outcomes panel and `shep outcome ls`. Scoring
   (`scoreOpportunity`) and the weekly line (`drawLine`) still use the raw
   `reviewHours` and `confidence` the user typed. A space that has learned
   its estimates run 1.6× over keeps over-filling its line, and autopilot
   (`linesToBuild`) keeps building from that over-full line.
2. **A harness regression is only a badge.** `compareToParent`
   (`domain/harness-learning/version-metrics.ts`) flags a version as
   Regressed once both it and its parent have `regressionMinSample` runs.
   Its only consumer is `ListHarnessHistoryUseCase`; nothing files a
   decision, nothing rolls back, and an auto-adopted regressed version keeps
   shaping every later feature until someone happens to open `/learning`.
   Spec 150 stated "a verdict only flags; rollback stays a person's
   decision". That stays true for versions a person adopted; it no longer
   holds for versions the adoption policy adopted on its own.

Both gaps were verified in code at `b514e0d` (no consumer of
`HarnessVersionTrend.Regressed` outside the history use case; no consumer of
`calibrate()` outside the outcomes list).

## Decisions (resolved inline)

- **Calibration is computed at read time, never written back.** The stored
  `reviewHours` and `confidence` stay exactly what the user entered;
  surfaces show raw and calibrated side by side.
- **What calibration changes.** A space-wide hours factor (actual ÷
  estimated over timed outcomes) scales every open opportunity's review
  hours for the line and for score. A per-source confidence factor
  (that source's solved rate ÷ the space's solved rate) scales confidence,
  so an `OpportunitySource` whose bets solve less often ranks lower. A
  uniform hours factor alone cannot change ranking, only the line — that is
  intended and documented.
- **Floors and bounds.** No factor applies below `MIN_CALIBRATION_SAMPLE`
  (5) timed outcomes for hours, 5 judged outcomes for a source, and judged
  outcomes from at least two sources for confidence. Hours factor is clamped
  to [0.5, 3]; confidence factor to [0.5, 1.5]; calibrated confidence never
  exceeds 1.
- **Scope and switch.** Per space. `OpportunityWeights` gains an optional
  `calibrateEstimates` (unset = on). It applies only while the `outcomes`
  feature flag is on, read per call.
- **Regression check runs after each recorded run outcome**, in
  `learnFromRun` right after `RecordVersionOutcomeUseCase`, for the version
  that run used. Outcome rows change only when a run finishes, so this is
  the complete trigger — no scheduler, no read-time side effect (the
  mistake spec 152 removes from the fleet breaker).
- **Who may roll back automatically.** Only when the version was adopted by
  the adoption policy (`adoptedBy = policy`) and the current policy would
  still auto-adopt it (`canAutoAdopt`). A version a person adopted is never
  rolled back without a person: that is the user-final-authority invariant
  of spec 093. Scripts/hooks versions can never be auto-adopted, so they can
  never be auto-rolled-back either.
- **Otherwise an inbox decision.** New `DecisionKind.HarnessRegression`
  with Roll back / Keep. Keep records `regressionKeptAt/By` on the version
  so the same version is not asked about again. The question is settled
  whenever the matter is decided anywhere: rollback (any surface), keep,
  adoption of a newer version, or the trend recovering.
- **Flags.** Calibration sits behind `outcomes`; regression handling behind
  `selfLearning`. The inbox question follows the existing rule: with
  `collaboration` off no question is filed, and the regression is visible
  and actionable on `/learning` and `shep learn` instead.

## Success Criteria

- [ ] With ≥5 timed outcomes whose actual hours are 2× estimates, the board
      line holds half as many estimated hours as before, and every surface
      that shows an opportunity's hours shows the raw and calibrated value.
- [ ] With fewer than the floor, or `calibrateEstimates` off, or the
      `outcomes` flag off, board, line and autopilot output are byte-for-byte
      what they are today.
- [ ] No code path writes a calibrated value to `opportunities.review_hours`
      or `opportunities.confidence` (repository-level test).
- [ ] When a policy-adopted version turns Regressed after a run, it is
      rolled back to its parent within that run's `learnFromRun`, with a
      reason naming the friction change and sample sizes.
- [ ] When a person-adopted version turns Regressed, exactly one
      HarnessRegression decision is filed; answering Roll back or Keep from
      web, CLI or TUI applies it and settles the question; rollback or
      adoption from any other surface also settles it.
- [ ] A kept version is not asked about again; the history shows who kept
      it and when.
- [ ] Web, CLI and TUI offer the same regression actions (parity).

## Affected Areas

| Area | Impact | Reasoning |
| ---- | ------ | --------- |
| `domain/shared/outcomes.ts`, `opportunity-score.ts`, new `estimate-calibration.ts` | High | Calibration factors and calibrated scoring/line |
| `application/use-cases/opportunities/`, `outcomes/` | Medium | Board, show and outcomes list share one calibration loader |
| `tsp/domain/entities/opportunity.tsp`, `learned-harness.tsp`, `tsp/agents/decision.tsp`, `tsp/common/enums/telemetry.tsp` | Medium | `calibrateEstimates`, `adoptedBy`, `regressionKeptAt/By`, `HarnessRegression`, telemetry event |
| SQLite migration, mappers, `sqlite-opportunity` / `sqlite-learned-harness` repositories | Medium | New optional columns, written and read in every column list |
| `domain/harness-learning/`, `application/use-cases/harness-learning/` | High | Regression policy, decision, check/resolve/keep use cases, settler |
| `answer-agent-question.use-case.ts` | Low | Route HarnessRegression answers |
| `infrastructure/services/agents/feature-agent/learn-from-run.ts`, `feature-agent-worker.ts` | Low | Trigger the check after an outcome is recorded |
| Web `/opportunities`, `/learning`; CLI `shep opportunity`, `shep outcome`, `shep learn`; TUI harness decisions | Medium | Raw vs calibrated display, calibrate toggle, Keep action, regression items |
| `translations/*/web.json`, `translations/*/cli.json` (9 locales) | Low | New strings |
| `docs/architecture/outcomes.md`, `opportunities.md`, `self-learning-harness.md`, `docs/guides/opportunities.md` | Low | Behaviour documented |

## Dependencies

- Builds on 126 (scoring), 130 (outcomes), 132 (autopilot consumes the
  line), 150 (versions, outcomes, adoption policy) and 093 (inbox decisions,
  user final authority).
- 155-autonomous-fleet-controller consumes the calibrated board this
  feature produces; 155 should land after this.
- No dependency on 152 or 154.

## Out of Scope

- Learning or rewriting the space's scoring weights (reach, revenue,
  urgency, strategic) from outcomes.
- Per-opportunity or per-product-line hours factors.
- A scheduled sweep of historical regressions; only versions that receive a
  new run outcome are checked.
- Changing the friction score or `TREND_TOLERANCE`.

## Size Estimate

**L** — two independent loops, each touching domain, application,
persistence (TypeSpec + migration + mapper + repository SQL) and three
presentation surfaces with i18n in nine locales. No new infrastructure
adapter and no new library.
