## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Architecture Overview

```
 S1 feature run (worker)                         daemon (background-sync)
 ─────────────────────────                       ─────────────────────────────
 gate evaluator ── guardrail auto-approve ─┐     due-work watcher (1 min, serial)
              └─ autonomous supervisor ────┤            │
 BatchApprove --low-risk ──────────────────┼──► Record  ▼
 node-helpers: allowPrd/allowPlan skip ────┤   Automatic RunApprovalAuditUseCase.runDue
 merge node:   allowMerge auto-merge ──────┘   Approval   │  budget (auditsLeft)
                                               UseCase    │  BuildApprovalAuditEvidence
          flag off → no-op                      │         │   ├ spec + request
          shouldAudit → Pending / NotSampled    │         │   ├ checkpoint diff @approval
          latest GitCheckpoint commit ──────────┘         │   ├ GateMetrics (CollectGateMetrics)
                                                          │   └ guardrail eval / supervisor rationale
                                                          │  chooseAuditor → IStructuredAgentCaller
                                                          │   (tools [], MCP off, fresh context)
                                                          │  checkAuditAnswer → ApprovalAudit verdict
                                                          ▼
                       ┌──────────── Disagree ────────────┴──────── Agree / Inconclusive
                       ▼                                   ▼
   merge node: audit-gate.checkAuditHold         ProposeGuardrailTighteningUseCase
   (HasOpenAuditHoldUseCase) → merge gate         applyTightening + isTightening
   opens for a person (unmerged only)             ├ Propose → inbox GuardrailTightening (Apply/Dismiss)
                                                  └ ApplyTightening (opt-in, High, supervisor rule)
                                                     → ConfigureSupervisorUseCase + inbox Keep/Revert
                                                          │
   GetApprovalAuditSummaryUseCase  ◄──────────────────────┘
     → `shep fleet audits`, `shep fleet status` line, `/audits`, fleet status bar,
       factory status (space scope), spec 155 fleet controller
```

## Clean Architecture Layering

| Layer | What lives there |
| ----- | ---------------- |
| Domain (`domain/shared/`, TypeSpec) | `ApprovalAudit`, enums, sampling, budget, auditor choice, tightening algebra, answer checks, summary — pure, no I/O |
| Application (`use-cases/approval-audit/`, ports) | Record, evidence, prompt, run, propose, resolve, settler, hold, summary, list; `IApprovalAuditRepository` port; agents only through `IStructuredAgentCaller` |
| Infrastructure | SQLite repository, mappers, migrations, DI module; the feature-agent capture and merge-hold hooks reach application code only through optional dependencies the worker injects |
| Presentation | `shep fleet audits`, status lines, `/audits`, chip, card, settings section — thin, calling use cases only |

The dependency rule holds throughout: no use case imports infrastructure, and no
node imports a use case.

## Implementation Strategy

**MANDATORY TDD**: All phases with executable code follow RED-GREEN-REFACTOR cycles.

1. **Foundation first** (phase 1). The entity, enums, `ApprovalAuditConfig`,
   the flag, `DecisionKind.GuardrailTightening` and the telemetry event are
   authored in TypeSpec and regenerated with `pnpm tsp:codegen` (not
   `tsp:compile` — LESSONS). The flag follows the full 11-step checklist in
   LESSONS.md, and the config rides one JSON column with its own mapper, like
   `learning_config`. Adding a `DecisionKind` member: grep string literals
   (`'harness_change'`-style) as well as `DecisionKind.` (LESSONS "Adding Enum
   Members"). Migration numbers follow the implementation order 152 (177) →
   153 (178) → 154 (179, 180) → 155 (181); if main has moved on, take the
   next free number and keep the order.
2. **Pure rules next** (phase 2, parallel). Sampling, budget, auditor choice,
   disagreement rate, the tightening algebra and answer validation are pure
   functions under `domain/shared/` with no `.js` relative imports. Everything
   risky — what counts as tightening, what counts as a valid answer — is
   decided here and unit-tested exhaustively before any I/O exists.
3. **Capture** (phase 3). `RecordAutomaticApprovalUseCase` is wired into the
   four paths. The gate evaluator and the batch use case call it directly
   (both already resolve from the container). The graph nodes cannot import
   application code, so the worker passes an optional `recordPreAuthorizedGate`
   dependency into node-helpers and the merge node — the same shape as
   `checkDocsGate`. Absent dependency = no-op, so every existing node test stays
   byte-identical.
4. **Audit run and return paths** (phase 4). Evidence → prompt → structured
   call → validated verdict → persistence, then the two corrective returns: the
   merge hold (a third veto beside CI and docs) and the tightening proposal
   (an inbox decision with a settler that closes it when the audit is resolved
   on any surface — LESSONS "A gate files an inbox question that nothing
   closes"). The daemon watcher is wired last, once a single audit works end to
   end under test.
5. **Surfaces** (phase 5). One summary use case feeds every surface and spec
   155. CLI and web offer the same actions (list, show, acknowledge, dismiss,
   run now — LESSONS parity rule). The new `/audits` page gets a sidebar entry
   gated on the flag; server actions return `FEATURE_OFF_ERROR` when it is off;
   every component has a story; keys go into all nine locales in the same
   change. `GetFleetOverviewUseCase` is not touched (spec 152 owns it): the
   fleet status bar reads the summary through its own server action.
6. **Docs** (phase 6).

## Files to Create/Modify

### New Files

| File | Purpose |
| ---- | ------- |
| `tsp/agents/approval-audit.tsp` | `ApprovalAudit` entity and its seven enums |
| `migrations/179-add-approval-audit-settings.ts` | `feature_flag_approval_audit`, `approval_audit_config` columns |
| `migrations/180-create-approval-audits.ts` | `approval_audits` table + `(feature_id, verdict, resolution)` and `(status, created_at)` indexes |
| `mappers/settings-approval-audit.mapper.ts`, `mappers/approval-audit.mapper.ts` | Row ⇄ entity |
| `repositories/sqlite-approval-audit.repository.ts` + port | `create`, `update`, `findById`, `listDue`, `list(filter)`, `countSince`, `findOpenHold` |
| `di/modules/register-approval-audit.ts` | Repository token + use cases |
| `domain/shared/approval-audit.ts` | `shouldAudit`, `ALWAYS_AUDIT`, `auditsLeft`, `chooseAuditor`, `summarizeAudits` |
| `domain/shared/approval-audit-config.ts` | Defaults and bounds (`DEFAULT_AUDIT_SAMPLE_RATE`, `MAX_AUDITS_PER_DAY_LIMIT`, …) |
| `domain/shared/guardrail-tightening.ts` | `applyTightening`, `isTightening` |
| `domain/shared/approval-audit-answer.ts` | `APPROVAL_AUDIT_SCHEMA`, `checkAuditAnswer` |
| `domain/shared/approval-audit-decision.ts` | Question id prefix, option ids, question text |
| `use-cases/approval-audit/*` | Record, evidence, prompt, run, propose, resolve, settler, hold, summary, list |
| `nodes/merge/audit-gate.ts` | `auditBlocksAutoMerge` helper, mirrors `docs-gate.ts` |
| `cli/commands/fleet/audits.command.ts` | `shep fleet audits [list|show|ack|dismiss|run]` |
| `web/app/audits/page.tsx`, `actions/approval-audits.ts`, `components/features/audits/*` | Page, server actions, components + stories |
| `components/features/settings/approval-audit-settings-section.tsx` | Rate, budget, auditor agent/model, hold, tightening policy |
| `docs/architecture/approval-audit.md`, `docs/guides/approval-audit.md` | Architecture + user guide |

### Modified Files

| File | Changes |
| ---- | ------- |
| `tsp/domain/entities/settings.tsp` | `FeatureFlags.approvalAudit = false`, `ApprovalAuditConfig`, `Settings.approvalAudit?` |
| `tsp/agents/decision.tsp` | `DecisionKind.GuardrailTightening` |
| `tsp/common/enums/telemetry.tsp` | `TelemetryEvent.ApprovalAuditCompleted` |
| `feature-flag-catalog.ts`, `settings-defaults.factory.ts`, `settings.mapper.ts`, `sqlite-settings.repository.ts`, `web/lib/feature-flags.ts` | Flag + config wiring (LESSONS checklist) |
| `telemetry-events.ts` | Property map for the new event |
| `batch-approve-features.use-case.ts` | Record low-risk approvals |
| `feature-agent-supervisor-gate-evaluator.ts` | Record guardrail and autonomous approvals |
| `node-helpers.ts`, `merge.node.ts`, `feature-agent-worker.ts` | Pre-authorized capture + audit hold deps |
| `get-factory-status.use-case.ts` | `approvalAudit` summary for the space |
| `background-sync.ts` | Approval-audit due-work watcher |
| `fleet/index.ts`, `fleet/status.command.ts`, `factory/index.ts` | Subcommand, status line, factory line |
| Sidebar, fleet status bar, factory cards, settings page | Entry, chip, card, section |
| `translations/*/web.json`, `translations/*/cli.json` | Nine locales each |

## Testing Strategy (TDD: Tests FIRST)

### Unit Tests

- Domain: table-driven tests for `shouldAudit` (every mechanism × gate, rate 0
  and 1, determinism), `auditsLeft`, `chooseAuditor` (each independence level,
  unavailable configured agent), `summarizeAudits` (empty, all skipped,
  coverage), `applyTightening` / `isTightening` (every kind; removal, raised
  limit, `autoApprove` false→true and dropped pattern all rejected),
  `checkAuditAnswer` (bad enum, oversize findings, invalid proposal dropped
  while verdict kept).
- Use cases with in-memory doubles injected by token: flag off no-op, sampling
  stored, checkpoint recorded, never throws; evidence has no transcript and
  falls back to `LiveWorktree`; run handles budget, timeout, invalid output
  (`Inconclusive`), telemetry; propose files exactly one decision and settler
  closes it; resolve releases the hold; hold only for unmerged + open Disagree.
- Infrastructure: `audit-gate.ts` like `docs-gate.test.ts`; gate evaluator and
  node-helpers call the recorder on the auto paths only; the merge node opens
  the gate when the hold is on and auto-merges when it is off.
- CLI: command output and flag gating.

### Integration Tests

- `sqlite-approval-audit.repository.test.ts` against a migrated database:
  round trip, `listDue` ordering, `countSince`, `findOpenHold`.
- `sqlite-settings.repository.test.ts`: flag and config persist through INSERT
  and UPDATE (the SQL is a separate source of truth from the mapper).

### E2E Tests

- `tests/e2e/web/approval-audits.spec.ts`: with seeded audits, `/audits` lists a
  disagreement, the detail sheet shows findings and the proposal, Dismiss
  updates the row, and the rest of the page (summary card, filters) survives the
  interaction. Flag off → the sidebar entry and page are absent.

## Risk Mitigation

| Risk | Mitigation |
| ---- | ---------- |
| Recording breaks a gate path | Recorder swallows and logs every error; optional node deps default to no-op; existing node tests unchanged |
| The auditor is not really independent | Independence level recorded per verdict and shown in the summary; prompt test proves no transcript; tools and MCP off |
| Prompt injection in the diff | No tools, schema-validated enums, `checkAuditAnswer`, `isTightening`; output never executed |
| Audit cost grows with autopilot | Sampling, daily budget, recorded `BudgetExhausted` skips, per-call timeout |
| Merge hold strands a feature | Hold only blocks the automatic merge; the merge gate opens and a person can approve; resolving the audit clears the hold |
| Inbox question never closes | Settler closes it on resolve from any surface (spec 150 pattern) |
| Evidence drift (checkpoint gone) | Fallback recorded as `LiveWorktree`; missing evidence → `Inconclusive`, never `Agree` |
| Migration number collision with 152/153/155 | Renumber to the next free number on main when implementing |
| Flag wiring step missed | Follow the LESSONS checklist; settings repository integration test and settings page e2e cover persistence and rendering |
