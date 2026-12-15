# Data Model: independent-approval-audit

> Entity definitions for 154-independent-approval-audit

## Status

- **Phase:** Planning
- **Updated:** 2026-12-15

## Overview

One new entity, `ApprovalAudit`, holds both the audit **subject** (an approval
that closed without a person) and its **verdict**: a subject has at most one
verdict, and every query needs both. The audit configuration rides on `Settings`
as `ApprovalAuditConfig` (one JSON column, like `LearningConfig`). Three existing
enums gain a member. All types are authored in TypeSpec and generated into
`packages/core/src/domain/generated/output.ts`.

## New Entities

### ApprovalAudit

**Location:** `tsp/agents/approval-audit.tsp` — table `approval_audits` (migration 180)

| Property | Type | Required | Description |
| -------- | ---- | -------- | ----------- |
| id | UUID | Yes | From `BaseEntity` |
| featureId | string | Yes | Feature whose gate was approved |
| agentRunId | string | Yes | Run that hit the gate |
| gate | GuardrailGateType | Yes | `prd`, `plan` or `merge` (never `all`) |
| mechanism | AutomaticApprovalMechanism | Yes | Which automatic path approved it |
| actorId | string | No | `supervisor:<runId>` when the approval carried an actor |
| scopeType | SupervisorScopeType | Yes | Scope of the policy/settings that granted it (`global` for pre-authorized gates) |
| scopeId | string | No | App or repo id of that scope |
| guardrailRuleId | string | No | Rule that permitted a guardrail or low-risk approval |
| supervisorDecisionId | string | No | `SupervisorDecision` behind an autonomous approval |
| checkpointCommit | string | No | Git checkpoint commit at approval time (spec 138) |
| approvedAt | utcDateTime | Yes | When the gate closed |
| sampled | boolean | Yes | Chosen for audit (always true for always-audit categories) |
| alwaysAudit | boolean | Yes | Selected by an always-audit category, not by sampling |
| status | ApprovalAuditStatus | Yes | Lifecycle of the audit |
| skipReason | ApprovalAuditSkipReason | No | Why a sampled audit did not run |
| verdict | ApprovalAuditVerdict | No | Set when `status = Completed` |
| severity | ApprovalAuditSeverity | No | Set for `Disagree` |
| findings | string[] | No | Capped plain-text findings (≤ 10 × 500 chars) |
| proposalKind | GuardrailTighteningKind | No | The one tightening the auditor proposed |
| proposalRuleId | string | No | Rule the proposal targets (absent for an added rule) |
| proposalValue | string | No | Limit or glob for the proposal, validated by the domain |
| previousRulesJson | string | No | Rules before an applied tightening, for exact Revert |
| auditorAgentType | AgentType | No | Agent type that audited |
| auditorModelId | string | No | Model that audited |
| independence | AuditorIndependence | No | Independence actually achieved |
| evidenceSource | ApprovalAuditEvidenceSource | No | Checkpoint or live worktree |
| holdsMerge | boolean | Yes | An open disagreement holds this feature's automatic merge |
| resolution | ApprovalAuditResolution | Yes | `Open` until a person or the policy settles it |
| auditedAt | utcDateTime | No | When the verdict was stored |
| error | string | No | Local-only diagnostic for an `Inconclusive` verdict (never sent in telemetry) |
| createdAt / updatedAt | utcDateTime | Yes | From `BaseEntity` |

**Indexes:** `(feature_id, verdict, resolution)` for the merge hold;
`(status, created_at)` for the due queue.

**Relationships:**

- Many audits → one `Feature` (`featureId`) and one `AgentRun` (`agentRunId`).
- Optional → one `SupervisorDecision` (`supervisorDecisionId`).
- Optional → one `GitCheckpoint` by commit (`checkpointCommit`).
- Optional → one inbox `AgentQuestion` of kind `GuardrailTightening`, keyed by
  `approval-audit:<id>` in the question id (the spec 150 pattern).

### ApprovalAuditConfig (value object on Settings)

**Location:** `tsp/domain/entities/settings.tsp` — column `settings.approval_audit_config` (JSON, migration 179)

| Property | Type | Required | Description |
| -------- | ---- | -------- | ----------- |
| sampleRate | float64 | Yes (default 0.2) | Share of non-always-audit approvals audited, 0..1 |
| maxAuditsPerDay | int32 | Yes (default 20) | Rolling 24-hour cap; overflow is `Skipped / BudgetExhausted` |
| auditorAgentType | AgentType | No | Agent type for audits; unset = implementer's type |
| auditorModel | string | No | Model for audits; unset = a different catalogued model when one exists |
| holdMergeOnDisagreement | boolean | Yes (default true) | Open disagreement forces the merge gate open |
| tighteningPolicy | GuardrailTighteningPolicy | Yes (default Propose) | Propose only, or apply High-severity supervisor-rule tightenings |

## New Enums

| Enum | Members |
| ---- | ------- |
| AutomaticApprovalMechanism | GuardrailAutoApprove, SupervisorAutonomous, LowRiskBatch, PreAuthorizedGate |
| ApprovalAuditStatus | NotSampled, Pending, Running, Completed, Skipped |
| ApprovalAuditVerdict | Agree, Disagree, Inconclusive |
| ApprovalAuditSeverity | Low, Medium, High |
| AuditorIndependence | DifferentAgent, DifferentModel, FreshContext |
| ApprovalAuditEvidenceSource | Checkpoint, LiveWorktree |
| ApprovalAuditSkipReason | BudgetExhausted, EvidenceUnavailable |
| ApprovalAuditResolution | Open, Acknowledged, Applied, Dismissed, Reverted |
| GuardrailTighteningKind | LowerMaxDiffLines, LowerMaxFilesChanged, AddBlockedPath, RequireCiPass, DisableAutoApprove, DisablePreAuthorizedGate |
| GuardrailTighteningPolicy | Propose, ApplyTightening |

## Modified Entities

### FeatureFlags

**Changes:**

- Add `approvalAudit: boolean = false` (column `feature_flag_approval_audit`, Experimental group).

### Settings

**Changes:**

- Add `approvalAudit?: ApprovalAuditConfig` (runtime defaults when absent).

### DecisionKind

**Changes:**

- Add `GuardrailTightening: "guardrail_tightening"`.

### TelemetryEvent

**Changes:**

- Add `ApprovalAuditCompleted` with properties `mechanism`, `gate`, `verdict`,
  `severity?`, `independence`, `durationBucket` — enums and a bucket only.

## Value Objects

### ApprovalAuditEvidence (application type, not persisted)

| Property | Type | Description |
| -------- | ---- | ----------- |
| request | string | Feature request and description |
| spec | string \| undefined | Spec artifact text at the recorded checkpoint |
| diff | FileDiff[] (capped) | Baseline checkpoint → recorded commit |
| metrics | GateMetrics | From `CollectGateMetricsUseCase` |
| approval | `{ mechanism, gate, rule?, evaluation?, rationale?, confidence? }` | Why it was approved |
| evidenceSource | ApprovalAuditEvidenceSource | Checkpoint or live worktree |

Deliberately has **no** transcript, session id or run log field.

### ApprovalAuditSummary (application type)

| Property | Type | Description |
| -------- | ---- | ----------- |
| scope | `{ type, id? }` | Global, repo, app or space |
| windowDays | number | Rolling window |
| recorded / sampled / audited / skipped | number | Coverage counts |
| disagreed | number | `Disagree` verdicts |
| disagreementRate | number \| undefined | `disagreed / audited`; undefined when nothing was audited |
| openHolds | number | Features whose auto-merge is held |
| independence | Record<AuditorIndependence, number> | How independent the audits were |
