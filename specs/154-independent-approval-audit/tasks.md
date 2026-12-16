## Summary

Independent audit (S3*) of approvals made without a person — 16 tasks across 6
phases: foundation (1–3), pure rules (4–5), capture (6–7), audit run and return
paths (8–12), surfaces (13–15), docs (16).

## Implementation deviations

- Pre-authorized gates are reported through a worker-set hook
  (`feature-agent/approval-audit-context.ts`, the phase-timing-context pattern) used by
  `executeNode` and the merge node, instead of a dependency threaded through every node
  factory; an unset hook is a no-op.
- Applying or reverting a tightening writes `SupervisorPolicy.guardrailRulesJson` through the
  policy repository (`guardrail-policy-rules.ts`); `ConfigureSupervisorUseCase` replaces the
  whole policy and takes no actor. The actor is recorded on the inbox answer and the audit.
- The person actions are a TypeSpec enum `ApprovalAuditAction` (Acknowledge, Dismiss, Apply,
  Revert); Keep on an applied tightening maps to Acknowledge. `auditActions` and
  `canRunAudit` in `domain/shared/approval-audit.ts` decide what every surface offers.
- A merge stays held while the audit is Open or Applied by the policy; any person's
  resolution clears `holdsMerge`.
- Evidence metrics are derived from the audited diff (checkpoint or live) rather than from
  `CollectGateMetricsUseCase`, which reads the current worktree; the spec text is read
  through a new `ISpecTextReader` port.
- The telemetry duration property is `duration` (a DurationBucket), matching the other events.
- The fleet status bar chip was not added: the web fleet bar reads `GetFleetOverviewUseCase`,
  which spec 152 owns; the rate is on `/audits`, the factory card and `shep fleet status`.
- Disabling a pre-authorized gate, when a person applies it, turns the gate off in
  `workflow.approvalGateDefaults` (new features); running features keep their gates.

## Acceptance Checklist

Before marking feature complete:

- [ ] All tasks completed
- [ ] Flag off is byte-identical: no rows, no prompts, no UI
- [ ] Each of the four automatic-approval paths records exactly one subject
- [ ] No transcript can reach the auditor; tools and MCP are off
- [ ] Disagree on an unmerged feature opens its merge gate; a person can still merge
- [ ] Only monotonic tightenings are filed or applied; Revert is exact
- [ ] CLI and web offer the same audit actions
- [ ] `pnpm validate`, `pnpm test:unit`, `pnpm test:int`, `pnpm build`, `pnpm build:storybook` and the audits e2e pass
