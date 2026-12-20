## Summary

Foundation (task-1) first; the calibration track (tasks 2-6) and the
regression track (tasks 7-13) are independent after it; docs (task-14) and
verification (task-15) close the feature.

## Acceptance Checklist

- [ ] Calibrated line and score, raw and calibrated shown everywhere
- [ ] No calibration below the floor, with the switch off, or with `outcomes` off
- [ ] Stored estimates never rewritten
- [ ] Policy-adopted regressed version rolled back automatically
- [ ] Person-adopted regressed version gets exactly one inbox decision
- [ ] Decision settled by every path that decides it
- [ ] Web, CLI and TUI parity for Roll back / Keep
- [ ] Docs updated; full local verification green

## Implementation notes (deviations from the plan)

- **Regression check outcome (task-9):** the typed outcome is a TypeSpec enum,
  `HarnessRegressionCheckOutcome`, with one member the plan did not list: `Failed` (the check
  caught an error and changed nothing — it never throws).
- **Answer routing (task-10):** `AnswerAgentQuestionUseCase` sends both harness decision kinds to
  `ResolveHarnessDecisionUseCase`, which hands a regression answer to
  `ResolveHarnessRegressionUseCase` — one resolver entry point instead of a second injected
  dependency. `RollbackHarnessVersionUseCase` now injects `HarnessDecisionSettler`, takes an
  `actor`, records it as the restored version's `adoptedBy` and settles the regression question.
- **Keep (task-10):** `KeepHarnessVersionUseCase` takes either a `versionId` or a
  `repositoryPath` (the current version), so the inbox, `shep learn keep` and the web share it.
- **Shared helpers:** `formatCalibrated` lives in `domain/shared/estimate-calibration.ts` and is
  used by the web rows, the capacity bar and the CLI (the plan had a web-only formatter).
  `awaitsRegressionDecision` (`regression-policy.ts`) decides, for web, CLI and TUI alike, when
  Roll back / Keep is offered.
- **Outcomes list (task-4):** `ManageOutcomesUseCase.list` also returns the `estimate` the
  outcomes imply. The web Outcomes panel shows the board's applied calibration (with the space
  switch), and `shep outcome ls` prints the implied factors or how many outcomes are still needed.
- **Automatic rollback label (task-12):** no separate "rolled back automatically" badge; the
  detail shows the recorded reason, which for the policy reads
  `regressed: friction +N% vs parent over A/B runs`.
- **TUI (task-13):** the console's answer is `{ accept, feedback? }` (was `{ adopt, ... }`): `a`
  adopts a candidate or rolls a regression back, `r` rejects with feedback or keeps at once.
- **Storage:** `regression_kept_at` is an INTEGER (epoch ms), like every other timestamp column of
  `learned_harness_versions`, not TEXT.
