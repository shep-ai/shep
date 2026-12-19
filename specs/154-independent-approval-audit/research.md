## Status

- **Phase:** Research
- **Updated:** 2026-12-15

## Technology Decisions

### 1. Capture at the four call sites through one use case

**Options considered:**

1. Hook `ApproveAgentRunUseCase`
2. Infer from `activity_log` in a sweep
3. One `RecordAutomaticApprovalUseCase` called at each path

**Decision:** 3.

**Rationale:** the pre-authorized path never calls an approval use case
(`shouldInterrupt` returns false and the graph moves on), and
`BatchApproveFeaturesUseCase` approves with no actor, so 1 and 2 cannot see two
of the four paths. The call sites pass `{ featureId, runId, gate, mechanism,
scope, guardrailRuleId?, supervisorDecisionId? }`; the use case gates on the
flag, decides sampling once, records the latest `GitCheckpoint` commit and
never throws into the caller.

### 2. Frozen evidence, no transcript

**Options considered:**

1. Live worktree diff
2. Tools + worktree access for the auditor
3. Checkpoint diff at approval time in a typed bundle

**Decision:** 3, with `LiveWorktree` as a recorded fallback.

**Rationale:** the approved state is addressable through the checkpoint captured
when the node stopped at the gate. `ApprovalAuditEvidence` has no field that
could hold a transcript, so independence from the implementer's reasoning is a
type-level property, and a prompt test asserts it.

### 3. Independence without hardcoding a provider

**Decision:** `chooseAuditor` picks from configured values and the model
catalog only; the structured caller resolves the executor. The call always has
`tools: []`, `disableMcp: true` and no `resumeSession`.

### 4. Sampling

**Decision:** always-audit merge gates and autonomous supervisor approvals;
deterministic hash sampling for the rest; a daily budget with recorded skips.

### 5. Merge hold

**Decision:** a third auto-merge veto next to `ciBlocksAutoMerge` and
`docsBlocksAutoMerge`, through an optional `checkAuditHold` dependency the worker
provides (the same shape as `checkDocsGate`). Absent dependency or flag off =
no hold.

### 6. Tightening algebra

**Decision:** `GuardrailTighteningKind` ∈ { `LowerMaxDiffLines`,
`LowerMaxFilesChanged`, `AddBlockedPath`, `RequireCiPass`, `DisableAutoApprove`,
`DisablePreAuthorizedGate` }. `applyTightening` is total and pure;
`isTightening(before, after)` accepts only: every original rule still present,
each limit equal or lower (or newly set), blocked patterns a superset,
`requireCiPass` never true→false, `autoApprove` never false→true, and any added
rule. Anything else is dropped as invalid and the verdict keeps its findings.

## Library Analysis

No new libraries. Uses the existing structured agent caller, git checkpoint
service, umzug migrations, tsyringe DI, Commander and the web component stack.

## Security Considerations

- Model output is untrusted: parsed through a JSON schema, then
  `checkAuditAnswer` (enums only, findings capped at 10 × 500 characters, one
  proposal). It is rendered as plain text and never executed or interpolated
  into a shell or a rule without `isTightening`.
- The auditor gets no tools and no MCP, so a prompt injection inside the diff
  cannot reach files, the network or the gate itself.
- The diff in the prompt is capped (`MAX_AUDIT_DIFF_CHARS`) and fenced as data.
- The audit can only escalate: hold an auto-merge, propose or (opt-in) apply a
  monotonic tightening. It can never approve, reject, merge or loosen.
- Telemetry carries enums and buckets only — no findings, rule ids, paths or
  feature names (docs/telemetry.md).

## Performance Implications

- One structured call per audited approval, serial in the daemon, bounded by
  `maxAuditsPerDay` (default 20) and a per-call timeout.
- Recording is a single insert plus one checkpoint lookup on the gate path; it
  runs after the gate decision and never adds a model call to the feature run.
- The merge hold adds one indexed query (`feature_id`, `verdict`, `resolution`)
  at the merge node.
