## Problem Statement

Shep now lets work pass an approval gate without a person looking at it, along
four first-party paths:

| Path | Where | What closes the gate |
| ---- | ----- | -------------------- |
| Guardrail auto-approve | `FeatureAgentSupervisorGateEvaluator.applyGuardrails` | Deterministic `GuardrailRule`s pass and permit auto-approval; approved as `supervisor:<runId>` |
| Autonomous supervisor | `FeatureAgentSupervisorGateEvaluator.applyAutonomousVerdict` | An LLM supervisor verdict `approve` under `SupervisorAutonomy.autonomous` |
| Low-risk batch | `BatchApproveFeaturesUseCase` with `lowRisk` (`shep fleet approve --low-risk`, triage drawer) | `EvaluateFeatureLowRiskUseCase` filter; approved with **no actor at all**, indistinguishable from a person in `activity_log` |
| Pre-authorized gate | `shouldInterrupt` in `nodes/node-helpers.ts`, auto-merge in `nodes/merge/merge.node.ts` | `approvalGates.allowPrd/allowPlan/allowMerge` (user workflow defaults, per-feature settings, autopilot `fixGates` incl. `mergeFixes`) — the gate never opens and nothing is recorded |

Every check on these paths shares the production path's own evidence and
control channel: schema validation, the evidence node, CI and the supervisor
are all part of the operation they judge. The VSM assessment of Shep found no
materially independent audit (S3* = —). As automatic approval spreads
(autopilot, low-risk batches), nobody learns whether those approvals were
right, and the guardrails that granted them never get tighter from experience.

## Function (S3*)

A **complementary audit channel** for automatic approvals:

1. **Different evidence path.** The auditor reads a frozen evidence bundle —
   the feature's request and spec, the diff at the moment of approval (from
   the git checkpoint, spec 138), the gate metrics and CI result
   (`CollectGateMetricsUseCase`) and the approval's own recorded reason
   (guardrail rule + evaluation, or supervisor decision rationale). It never
   sees the implementer's transcript, session or reasoning, has no tools and
   no MCP.
2. **Different judge.** The auditor runs through `IStructuredAgentCaller`
   (resolved through the agent provider — no hardcoded agent type), in a
   fresh context, with the agent type and model the user configures for
   audits. The independence actually achieved (`DifferentAgent`,
   `DifferentModel`, `FreshContext`) is recorded on every verdict.
3. **Sampled, with always-audit categories.** Every merge-gate approval
   without a person (it ships to the base branch) and every autonomous
   supervisor approval (a model judged by no deterministic bound) is always
   audited. Everything else is sampled at a configurable rate (default 20%).
   A daily budget bounds cost; work dropped by the budget is recorded as
   `Skipped`, never silently.
4. **Post-hoc, never blocking the approved run.** Audits run in the daemon,
   not in the feature worker, after the gate has closed. The approved run is
   never paused, rolled back or rejected by an audit.
5. **Corrective return into S3/S1.**
   - A disagreement on a feature that has not merged yet **holds the
     automatic merge**: its merge gate opens for a person, exactly as an
     unverified CI result already does. Nothing else about the run changes.
   - A disagreement can carry one bounded **guardrail tightening** proposal
     (lower a limit, add a blocked path, require CI, turn off auto-approval
     for a rule, or turn off a pre-authorized gate). It is validated by a pure
     `isTightening` check and filed as a `GuardrailTightening` inbox decision.
     Loosening is never proposed or applied. With the opt-in
     `ApplyTightening` policy, a High-severity tightening of a supervisor
     guardrail rule is applied at once and filed as a Keep / Revert decision —
     the user keeps final authority (S5 unchanged).
   - A per-scope **disagreement rate** (audited, disagreed, coverage,
     skipped, independence mix) is shown on the fleet status bar, the
     factory status and a new `/audits` page, and exposed by a use case the
     fleet controller (spec 155) reads to judge its own decisions.

Untrusted model output is only ever parsed into typed enums, capped text and
one typed tightening proposal. It is never executed and never becomes a rule
without passing the domain checks.

## Success Criteria

- [ ] Each of the four automatic-approval paths records exactly one
      `ApprovalAudit` subject per approval when the `approvalAudit` flag is
      on, and none when it is off (flag off is byte-identical behaviour).
- [ ] Merge-gate and autonomous-supervisor approvals are always audited;
      other approvals are sampled deterministically at `sampleRate`; budget
      overflow is recorded as `Skipped` with `BudgetExhausted`.
- [ ] The auditor prompt is built only from the typed evidence bundle; a test
      proves no transcript, session id or agent-run log can reach it, and the
      call runs with no tools, MCP disabled and no resumed session.
- [ ] Every verdict records the auditor agent type, model and achieved
      independence level; missing or stale evidence or an invalid answer
      yields `Inconclusive`, never `Agree`.
- [ ] A `Disagree` verdict on an unmerged feature forces its merge gate open
      for a person (when `holdMergeOnDisagreement`, default on); a person's
      approval still merges; merged features are never touched.
- [ ] A tightening proposal reaches the inbox as a `GuardrailTightening`
      decision; only proposals that pass `isTightening` are filed; with
      `ApplyTightening`, only High-severity tightenings of supervisor
      guardrail rules apply, and Revert restores the previous rules.
- [ ] `shep fleet audits`, `/audits`, the fleet status bar and
      `shep factory status` / `/factory` show the per-scope disagreement rate
      and coverage; list, show, acknowledge, dismiss and run-now are offered
      on both CLI and web.
- [ ] The `ApprovalAuditCompleted` usage event carries only enums and
      buckets (mechanism, gate, verdict, severity, independence, duration).
- [ ] `pnpm validate`, `pnpm test:unit`, `pnpm test:int`, the audits e2e spec
      and `pnpm build:storybook` pass.

## Affected Areas

| Area | Impact | Reasoning |
| ---- | ------ | --------- |
| `tsp/agents/` (new `approval-audit.tsp`), `settings.tsp`, `decision.tsp`, telemetry enum | High | New entity and enums, `ApprovalAuditConfig`, `FeatureFlags.approvalAudit`, `DecisionKind.GuardrailTightening`, `TelemetryEvent.ApprovalAuditCompleted` |
| `domain/shared/` | High | Pure rules: sampling, budget, auditor choice, tightening algebra, answer checks, disagreement rate |
| `application/use-cases/approval-audit/` (new) | High | Record, evidence, run, propose/resolve, hold check, summary, list |
| `application/use-cases/fleet/batch-approve-features.use-case.ts` | Medium | Records low-risk approvals as audit subjects |
| `infrastructure/services/agents/feature-agent/` (gate evaluator, node-helpers, merge node, worker) | Medium | Capture at the guardrail, autonomous and pre-authorized paths; merge hold via an optional dependency like `checkDocsGate` |
| `infrastructure/persistence/sqlite/` + `repositories/` | Medium | Two migrations, settings mapper/SQL, new repository |
| `src/presentation/cli/commands/fleet/`, `background-sync.ts` | Medium | `shep fleet audits`, status line, daemon watcher |
| `src/presentation/web/` (`/audits`, fleet status bar, factory, settings) | Medium | Page, components with stories, server actions, flag gating, nine locales |
| `docs/architecture/` | Low | New `approval-audit.md`; supervision, autopilot and index links |

## Dependencies

- **093 supervision** — `SupervisorPolicy.guardrailRulesJson`, `SupervisorDecision`,
  `supervisorActor`, inbox decisions via `AskAgentQuestionUseCase`.
- **111 fleet control plane** — `GuardrailRule`, `CollectGateMetricsUseCase`,
  `EvaluateFeatureLowRiskUseCase`, `BatchApproveFeaturesUseCase`.
- **132 autopilot** — `fixGates(policy)` pre-authorizes prd/plan and, with
  `mergeFixes`, merge.
- **138 git checkpoints** — frozen diff at approval time via
  `GetFeatureCheckpointDiffUseCase` and `IGitCheckpointRepository`.
- **150 self-learning harness** — the inbox decision + settler pattern this
  feature mirrors (`OfferHarnessCandidateUseCase`, `harness-decision-settler`).
- **152 / 155** — siblings that also touch fleet surfaces; this spec deliberately
  does not modify `GetFleetOverviewUseCase` (152 owns it) and exposes
  `GetApprovalAuditSummaryUseCase` for 155.

## Out of Scope

- Auditing approvals a person made (only approvals without a person).
- Blocking, pausing or rejecting an already-approved run, reverting a merge,
  or opening a follow-up feature from a finding.
- Ever loosening a guardrail, or changing a user's workflow defaults without a
  person (pre-authorized-gate proposals are inbox-only).
- Auto-picking a different agent provider the user has not configured for audits.
- A TUI surface (CLI and web cover parity for this release).
- Claiming independence beyond what is recorded: with no configured auditor the
  level is `DifferentModel` or `FreshContext`, and surfaces say so.

## Size Estimate

**L** — one new entity with seven enums, two migrations, settings + flag wiring
across the full checklist, ~9 use cases, four capture sites inside the feature
agent, a merge-gate hold, a daemon watcher, CLI + web surfaces with stories and
nine locales. No new libraries; every piece reuses an existing pattern.
