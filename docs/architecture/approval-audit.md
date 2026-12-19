# Independent approval audit

Spec: [`specs/154-independent-approval-audit`](../../specs/154-independent-approval-audit/).
User guide: [`docs/guides/approval-audit.md`](../guides/approval-audit.md).

Shep can approve a feature-agent gate without a person. This feature records every such
approval and has a sample of them re-judged by an auditor that is independent of the agent
that did the work. Off by default behind the `approvalAudit` feature flag; with the flag off
nothing is recorded, no prompt is sent and no UI is shown.

## Automatic-approval paths

| Mechanism | Where it closes the gate | How it is captured |
| --------- | ------------------------ | ------------------ |
| `GuardrailAutoApprove` | `FeatureAgentSupervisorGateEvaluator.applyGuardrails` (every matching rule passes and permits auto-approval) | Records with the rule id and the supervisor actor |
| `SupervisorAutonomous` | `FeatureAgentSupervisorGateEvaluator` autonomous `approve` verdict | Records with the `SupervisorDecision` id |
| `LowRiskBatch` | `BatchApproveFeaturesUseCase` with `lowRisk` (`shep fleet approve --low-risk`) | Records each approval it made, with the rule and policy scope |
| `PreAuthorizedGate` | `executeNode` (requirements → `prd`, `plan`) and the merge node when `allowPrd` / `allowPlan` / `allowMerge` let the gate pass (this covers autopilot's `fixGates`) | The worker registers a recorder in `approval-audit-context.ts`, the phase-timing pattern; absent recorder = no-op |

A person's approval, a plain `shep fleet approve` and an escalated guardrail record nothing.
`RecordAutomaticApprovalUseCase` stores the subject with the feature's latest git
checkpoint (spec 138) and never throws to the approving caller.

## Sampling and budget

`domain/shared/approval-audit.ts`: every merge gate and every autonomous supervisor approval
is always audited (`isAlwaysAudit`); the rest are sampled by a stable FNV-1a hash of the audit
id against `sampleRate` (default 0.2). `RunApprovalAuditUseCase.runDue` runs in the daemon's
due-work watcher (one minute, never overlapping): stale Running audits get one retry, then
Pending audits run oldest first while `auditsLeft` (rolling 24 hours, default 20) allows; the
rest are `Skipped / BudgetExhausted`.

## Evidence and independence

`BuildApprovalAuditEvidenceUseCase` diffs the baseline checkpoint against the one recorded at
approval (falling back to the live worktree, recorded as `LiveWorktree`), derives the metrics
from that diff, and adds the request, the spec (through `ISpecTextReader`), the scope's
guardrail rules and the recorded approval reason. `ApprovalAuditEvidence` has no transcript,
session or run-log field. `chooseAuditor` picks a configured, available, different agent type
(`DifferentAgent`), else a different model of the implementer's type (`DifferentModel`), else a
fresh context (`FreshContext`); the level reached is stored on each verdict. The call goes
through `IStructuredAgentCaller` with no tools, MCP off, no resumed session and a timeout.
`checkAuditAnswer` validates the answer; an unusable answer or a failed call is `Inconclusive`,
never `Agree`.

## Corrective return

- **Merge hold.** A `Disagree` verdict on a feature that has not merged sets `holdsMerge`
  (when `holdMergeOnDisagreement`, default on). The merge node asks `HasOpenAuditHoldUseCase`
  beside the CI and docs vetoes (`nodes/merge/audit-gate.ts`); a hold opens the merge gate for
  a person, who can still approve. A failed lookup never blocks.
- **Tightening.** The auditor may propose one change. `domain/shared/guardrail-tightening.ts`
  re-applies it to the scope's current rules and `isTightening` proves it cannot widen what is
  auto-approved (kept rules, equal or lower limits, a superset of blocked paths, CI never
  un-required, auto-approval never turned on, and no added rule that would be the first to
  auto-approve a gate). `ProposeGuardrailTighteningUseCase` files a `GuardrailTightening`
  inbox decision (Apply / Dismiss), or under `ApplyTightening` applies a High-severity
  supervisor-rule change at once, keeps the previous rules and asks Keep / Revert. Disabling a
  pre-authorized gate is inbox-only; applied by a person, it turns the gate off in
  `approvalGateDefaults` for new features.
- **Resolution.** `ResolveApprovalAuditUseCase` acknowledges, dismisses, applies or reverts
  (exactly) from any surface; `auditActions` decides what is offered. Every person's resolution
  releases the hold, and `ApprovalAuditDecisionSettler` closes the inbox question.

## Surfaces

| Surface | Entry point |
| ------- | ----------- |
| CLI | `shep fleet audits list|show|ack|dismiss|apply|revert|run`, a line in `shep fleet status` and `shep factory status` |
| Web | `/audits` (sidebar entry), the factory status card, Settings → Approval audit |
| Summary | `GetApprovalAuditSummaryUseCase` (install, policy scope or space) — also read by spec 155 |
| Telemetry | `approval.audit.completed`: mechanism, gate, verdict, severity, independence, duration bucket |

## Persistence

Migration 179 adds `feature_flag_approval_audit` and `approval_audit_config` (JSON, resolved by
`resolveApprovalAuditConfig`). Migration 180 creates `approval_audits` with indexes on
`(feature_id, verdict, resolution)` and `(status, created_at)`.
