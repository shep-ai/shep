/**
 * @module Shep.Agents.ApprovalAudit
 *
 * Independent audit of approvals that closed without a person (spec 154).
 *
 * Four paths approve a feature-agent gate automatically: a deterministic
 * guardrail, an autonomous supervisor, `shep fleet approve --low-risk` and a
 * gate the user pre-authorized (allowPrd / allowPlan / allowMerge). Each such
 * approval is recorded as an `ApprovalAudit` subject. A sample of them, plus
 * every merge gate and every autonomous supervisor approval, is re-judged later
 * by an auditor that sees only the spec, the diff at approval time, the gate
 * metrics and the recorded approval reason, never the implementer's transcript.
 *
 * @see specs/154-independent-approval-audit/spec.yaml
 */
import "../common/base.tsp";
import "../common/enums/agent-config.tsp";
import "./fleet-guardrails.tsp";
import "./supervisor-policy.tsp";

@doc("Which automatic path approved a gate without a person")
enum AutomaticApprovalMechanism {
  @doc("A deterministic guardrail rule auto-approved the gate")
  GuardrailAutoApprove: "guardrail_auto_approve",

  @doc("The supervisor approved the gate under autonomous authority")
  SupervisorAutonomous: "supervisor_autonomous",

  @doc("`shep fleet approve --low-risk` approved the gate within guardrails")
  LowRiskBatch: "low_risk_batch",

  @doc("The user pre-authorized the gate (allowPrd, allowPlan or allowMerge), so it never stopped")
  PreAuthorizedGate: "pre_authorized_gate",
}

@doc("Lifecycle of one approval audit")
enum ApprovalAuditStatus {
  @doc("Recorded but not chosen for audit")
  NotSampled: "not_sampled",

  @doc("Chosen for audit and waiting for the daemon")
  Pending: "pending",

  @doc("The auditor is judging it now")
  Running: "running",

  @doc("The auditor returned a verdict")
  Completed: "completed",

  @doc("Chosen for audit but not run (see skipReason)")
  Skipped: "skipped",
}

@doc("The auditor's judgement of an automatic approval")
enum ApprovalAuditVerdict {
  @doc("The approval was justified")
  Agree: "agree",

  @doc("The approval should not have closed without a person")
  Disagree: "disagree",

  @doc("The audit could not reach a judgement (no answer, invalid answer or no evidence)")
  Inconclusive: "inconclusive",
}

@doc("How serious a disagreement is")
enum ApprovalAuditSeverity {
  @doc("Minor; worth knowing")
  Low: "low",

  @doc("A person should have looked")
  Medium: "medium",

  @doc("The approval let through something a person would have stopped")
  High: "high",
}

@doc("How independent the auditor actually was from the implementer")
enum AuditorIndependence {
  @doc("A different agent type from the one that implemented the feature")
  DifferentAgent: "different_agent",

  @doc("The same agent type with a different model")
  DifferentModel: "different_model",

  @doc("The same agent type and model in a fresh context with no tools")
  FreshContext: "fresh_context",
}

@doc("Where the audited diff came from")
enum ApprovalAuditEvidenceSource {
  @doc("The git checkpoint recorded at approval time")
  Checkpoint: "checkpoint",

  @doc("The feature's worktree as it is now (no checkpoint existed)")
  LiveWorktree: "live_worktree",
}

@doc("Why a sampled audit did not run")
enum ApprovalAuditSkipReason {
  @doc("The rolling daily audit budget was already spent")
  BudgetExhausted: "budget_exhausted",

  @doc("Neither a checkpoint nor a worktree held the approved change")
  EvidenceUnavailable: "evidence_unavailable",
}

@doc("How an audit's outcome was settled")
enum ApprovalAuditResolution {
  @doc("Not settled yet")
  Open: "open",

  @doc("A person read it and kept things as they are")
  Acknowledged: "acknowledged",

  @doc("The proposed guardrail tightening was applied")
  Applied: "applied",

  @doc("A person dismissed the disagreement")
  Dismissed: "dismissed",

  @doc("An automatically applied tightening was reverted")
  Reverted: "reverted",
}

@doc("What a person (or the inbox) can do with an audit")
enum ApprovalAuditAction {
  @doc("Read it and keep things as they are")
  Acknowledge: "acknowledge",

  @doc("Dismiss the disagreement")
  Dismiss: "dismiss",

  @doc("Apply the proposed tightening")
  Apply: "apply",

  @doc("Revert an applied tightening to the exact rules before it")
  Revert: "revert",
}

@doc("The one way an auditor may propose to tighten automatic approval")
enum GuardrailTighteningKind {
  @doc("Lower a rule's maxDiffLines")
  LowerMaxDiffLines: "lower_max_diff_lines",

  @doc("Lower a rule's maxFilesChanged")
  LowerMaxFilesChanged: "lower_max_files_changed",

  @doc("Add a glob to a rule's blockedPathPatterns")
  AddBlockedPath: "add_blocked_path",

  @doc("Require a passing CI result on a rule")
  RequireCiPass: "require_ci_pass",

  @doc("Turn a rule's autoApprove off (advise only)")
  DisableAutoApprove: "disable_auto_approve",

  @doc("Stop pre-authorizing a gate; only a person may apply this")
  DisablePreAuthorizedGate: "disable_pre_authorized_gate",
}

@doc("What happens to a tightening an auditor proposes")
enum GuardrailTighteningPolicy {
  @doc("File it in the inbox for a person (default)")
  Propose: "propose",

  @doc("Apply High-severity supervisor-rule tightenings at once and ask Keep or Revert")
  ApplyTightening: "apply_tightening",
}

/**
 * One automatic approval and, once audited, its verdict.
 *
 * A subject has at most one verdict and every query needs both, so they share
 * one row. `holdsMerge` is set for a Disagree verdict on a feature that has not
 * merged yet; while it is set and the audit is Open, the feature's automatic
 * merge waits for a person.
 */
@doc("An approval that closed without a person, and its independent audit")
model ApprovalAudit extends BaseEntity {
  @doc("Feature whose gate was approved")
  featureId: string;

  @doc("Agent run that reached the gate")
  agentRunId: string;

  @doc("Gate that was approved (prd, plan or merge)")
  gate: GuardrailGateType;

  @doc("Which automatic path approved it")
  mechanism: AutomaticApprovalMechanism;

  @doc("Actor recorded on the approval, e.g. supervisor:<runId>")
  actorId?: string;

  @doc("Scope of the policy or settings that granted the approval")
  scopeType: SupervisorScopeType;

  @doc("App or repository id of that scope")
  scopeId?: string;

  @doc("Guardrail rule that permitted a guardrail or low-risk approval")
  guardrailRuleId?: string;

  @doc("Supervisor decision behind an autonomous approval")
  supervisorDecisionId?: string;

  @doc("Git checkpoint commit at approval time (spec 138)")
  checkpointCommit?: string;

  @doc("When the gate closed")
  approvedAt: utcDateTime;

  @doc("Chosen for audit")
  sampled: boolean;

  @doc("Chosen by an always-audit category rather than by sampling")
  alwaysAudit: boolean;

  @doc("Lifecycle of the audit")
  status: ApprovalAuditStatus;

  @doc("Why a sampled audit did not run")
  skipReason?: ApprovalAuditSkipReason;

  @doc("The auditor's judgement, set when status is Completed")
  verdict?: ApprovalAuditVerdict;

  @doc("How serious a disagreement is")
  severity?: ApprovalAuditSeverity;

  @doc("Capped plain-text findings; data, never instructions")
  findings?: string[];

  @doc("The one guardrail tightening the auditor proposed")
  proposalKind?: GuardrailTighteningKind;

  @doc("Rule the proposal targets (absent when the proposal adds a rule)")
  proposalRuleId?: string;

  @doc("Limit or glob for the proposal, validated by the domain")
  proposalValue?: string;

  @doc("Rules before an applied tightening, kept for an exact Revert")
  previousRulesJson?: string;

  @doc("Agent type that audited")
  auditorAgentType?: AgentType;

  @doc("Model that audited")
  auditorModelId?: string;

  @doc("How independent the auditor actually was")
  independence?: AuditorIndependence;

  @doc("Where the audited diff came from")
  evidenceSource?: ApprovalAuditEvidenceSource;

  @doc("An open disagreement holds this feature's automatic merge")
  holdsMerge: boolean;

  @doc("How the outcome was settled")
  resolution: ApprovalAuditResolution;

  @doc("When the verdict was stored")
  auditedAt?: utcDateTime;

  @doc("Local diagnostic for an Inconclusive verdict; never sent in telemetry")
  error?: string;
}
