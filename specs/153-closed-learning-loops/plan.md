## Architecture Overview

```
Calibration loop (read time, per space)
───────────────────────────────────────
IOutcomeRepository ─┐
IOpportunityRepo ───┼─► loadSpaceCalibration (application/outcomes/space-calibration.ts)
                    │        │  calibrate()  ──►  estimateCalibration()   (domain, pure)
                    │        ▼
                    │   EstimateCalibration { hoursFactor, confidenceBySource, applied, samples }
                    │        │
ManageOutcomes.list ◄┤        ├─► GetOpportunityBoard ─► scoreOpportunity / drawLine (calibrated)
                    │        │        └─► RunAutopilot (linesToBuild), GetFactoryStatus, spec 155
                    │        └─► ManageOpportunities.show
gated by: featureFlags.outcomes && weights.calibrateEstimates !== false

Regression loop (event driven, per run)
───────────────────────────────────────
feature-agent-worker ─► learnFromRun ─► RecordVersionOutcome ─► CheckHarnessRegression
                                                                  │ compareVersionWithParent (shared with history)
                                                                  ├─ not adopted / not regressed / kept ─► no-op (+ settle Recovered)
                                                                  ├─ canAutoRollback ─► RollbackHarnessVersion(actor=policy) + telemetry
                                                                  └─ else ─► AskAgentQuestion(HarnessRegression) once
inbox answer ─► AnswerAgentQuestion ─► ResolveHarnessRegression ─► Rollback | KeepHarnessVersion
Rollback / Keep / Adopt(newer) from any surface ─► HarnessDecisionSettler.settleRegression
```

Clean Architecture: dependencies point inward. The new use cases depend on existing ports
(`IOutcomeRepository`, `IOpportunityRepository`, `ILearnedHarnessRepository`,
`IHarnessRefinementRepository`, `ISettingsRepository`, `ITelemetry`) and on
existing use cases; the worker (infrastructure) only gains one injected
dependency in `learnFromRun`.

## Implementation Strategy

1. **Foundation first (task-1).** All TypeSpec additions and the single
   migration land together so both tracks build on generated types. Every
   new field is optional to avoid fixture churn; repository round-trip tests
   use non-default values (LESSONS "settings column" and "four edits").
2. **Calibration track (tasks 2-6).** Pure domain first (factors, then
   calibrated scoring), then the shared loader, then the use cases, then
   surfaces. The "no calibration = today's output" equality test is written
   before any scoring change.
3. **Regression track (tasks 7-13).** Pure policy and decision, shared
   comparison extraction (history must not change behaviour), the check
   use case, the resolve/keep/settle closure, the worker trigger, then
   surfaces with parity across web/CLI/TUI.
4. **Docs and verification (tasks 14-15)** — architecture docs, guide,
   the spec 150 "rollback stays a person's decision" sentence rewritten,
   then the full local CI sequence.

The two tracks are independent after task-1 and can be implemented in
parallel worktrees; the plan lists them sequentially because they share
`translations/*` and `opportunities-fixtures.ts`-style fixture files.

## Files to Create/Modify

See `filesToCreate` / `filesToModify` above. Migration numbers follow the
implementation order 152 (177) → 153 (178) → 154 (179, 180) → 155 (181); if
main has moved on, take the next free number and keep the file name suffix.

## Testing Strategy (TDD: Tests FIRST)

Every task with code runs RED → GREEN → REFACTOR: the failing test named
in its `tdd.red` is committed first, then the minimal change, then cleanup.

- **Domain (unit, pure):** factor floors, clamps, per-source math,
  `scoreOpportunity`/`drawLine` equality without calibration and expected
  deltas with it; `canAutoRollback` truth table over policy × origin ×
  adoptedBy × executable components; decision builder/decoder round trip.
- **Application (unit, fakes):** loader shared by list and board returns
  identical numbers; board gating by flag and switch; check use case
  decision tree including idempotency and "Recovered" settling; resolve
  and keep; settler called from rollback, keep and adopt.
- **Infrastructure (integration, real SQLite):** migration idempotent on a
  pre-178 database; opportunity weights and learned-harness round trips
  with non-default values; `adopt(id, actor)` persists `adoptedBy`;
  nothing writes calibrated values to `opportunities`.
- **Presentation:** CLI formatter unit tests; TUI harness-decision items
  for the new kind; Storybook stories for every changed component with
  calibrated/uncalibrated and regressed/kept variants; web e2e
  `learning-regression.spec.ts` seeds a regressed adopted version and
  drives Keep and Roll back from the Learning page.

## Risk Mitigation

| Risk | Mitigation |
| ---- | ---------- |
| Calibration silently changes autopilot behaviour | Floor of 5, clamps, per-space switch, raw vs calibrated on every surface, equality test when not applied |
| Automatic rollback overrides a person | Rule requires `adoptedBy = policy` and current `canAutoAdopt`; unknown `adoptedBy` treated as person |
| Inbox question left pending forever (LESSONS) | One settler entry point called from rollback, keep, adopt and recovery; lifecycle test covers each |
| Badge and action disagree | History and check share `compareVersionWithParent` |
| New enum member missed in a string-literal comparison | Grep `harness_change` / `HarnessChange` literals and add the new kind's handling in the same task |
| New column dropped by repository SQL | Repository-level round-trip tests with non-default values |
| i18n parity test fails | All nine locales edited in the same task as the English keys |
