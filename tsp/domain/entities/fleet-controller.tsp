/**
 * @module Shep.Domain.Entities.FleetController
 *
 * Bounded, agent-owned whole-fleet control (spec 155).
 *
 * On each fleet tick a deterministic policy computes what the controller MAY
 * do — reorder queued admissions within hard bounds, hold one failing agent
 * type or repository for a capped time, retry crashed runs within a budget —
 * and a model chooses within that set. Every choice is recorded as a
 * `FleetControlDecision`; holds are `FleetAdmissionHold` rows. The controller
 * never resumes a pause, changes a limit or approves a gate, and the user
 * always wins: lifting a hold, clearing the plan or switching mode marks the
 * decision Overridden.
 *
 * @see specs/155-autonomous-fleet-controller/spec.yaml
 */
import "../../common/base.tsp";
import "../../common/enums/agent-config.tsp";

@doc("How much the fleet controller may do once its flag is on")
enum FleetControllerMode {
  @doc("Decisions are recorded as proposals; a person applies them")
  Advisory: "advisory",

  @doc("Validated decisions are enforced at once")
  Autonomous: "autonomous",
}

@doc("What one fleet control decision changes")
enum FleetControlDecisionKind {
  @doc("The order in which queued features are admitted")
  AdmissionOrder: "admission_order",

  @doc("A time-capped hold on one agent type or repository")
  Hold: "hold",

  @doc("Retries of crashed agent runs")
  Retry: "retry",

  @doc("The controller looked and chose to change nothing")
  NoAction: "no_action",
}

@doc("Lifecycle of a fleet control decision")
enum FleetControlDecisionStatus {
  @doc("Recorded in Advisory mode, waiting for a person to apply it")
  Proposed: "proposed",

  @doc("Enforced")
  Applied: "applied",

  @doc("The fleet changed between the decision and its enforcement, so nothing was enforced")
  Stale: "stale",

  @doc("The answer failed validation against the candidate set, so nothing was enforced")
  Rejected: "rejected",

  @doc("The decision could not be made (agent error or timeout), so nothing was enforced")
  Failed: "failed",

  @doc("A person overrode it (lifted the hold, cleared the plan or switched mode)")
  Overridden: "overridden",

  @doc("Its plan or hold reached its expiry")
  Expired: "expired",
}

@doc("What a fleet admission hold parks")
enum FleetHoldScope {
  @doc("Every queued feature that runs on one agent type")
  AgentType: "agent_type",

  @doc("Every queued feature in one repository")
  Repository: "repository",
}

@doc("How one fleet controller tick ended")
enum FleetControllerTickOutcome {
  @doc("The fleetController flag is off; nothing was read beyond settings")
  Disabled: "disabled",

  @doc("The last decision is younger than minDecisionIntervalMinutes")
  Skipped: "skipped",

  @doc("Nothing to decide, or the model chose to change nothing")
  NoAction: "no_action",

  @doc("The model call failed or timed out; nothing was enforced")
  Failed: "failed",

  @doc("The answer failed validation; nothing was enforced")
  Rejected: "rejected",

  @doc("The fleet changed before enforcement; nothing was enforced")
  Stale: "stale",

  @doc("Advisory mode recorded proposals for a person")
  Proposed: "proposed",

  @doc("Autonomous mode enforced the decisions")
  Applied: "applied",
}

@doc("An action a person can take on the fleet controller, offered alike by the CLI, web and TUI")
enum FleetControllerAction {
  @doc("Switch to Advisory: decisions become proposals")
  SwitchToAdvisory: "switch_to_advisory",

  @doc("Switch to Autonomous: validated decisions are enforced")
  SwitchToAutonomous: "switch_to_autonomous",

  @doc("Apply one Advisory proposal")
  ApplyProposal: "apply_proposal",

  @doc("Lift one active hold")
  LiftHold: "lift_hold",

  @doc("Clear the active admission plan; arrival order returns")
  ClearPlan: "clear_plan",
}

@doc("The fleet controller's mode and hard bounds (one row)")
model FleetControllerPolicy extends BaseEntity {
  @doc("How much the controller may do")
  mode: FleetControllerMode;

  @doc("Minimum minutes between model decisions (1-60)")
  minDecisionIntervalMinutes: int32;

  @doc("Furthest a feature may be placed behind its arrival position (0-10)")
  maxPositionShift: int32;

  @doc("Minutes after which a queued feature is admitted first, in arrival order (10-1440)")
  maxQueueWaitMinutes: int32;

  @doc("Failures of one scope in the breaker window before a hold is a candidate")
  holdMinFailures: int32;

  @doc("Finished runs of one scope in the breaker window before its failure rate counts")
  holdMinSample: int32;

  @doc("Failure rate percent of one scope before a hold is a candidate")
  holdFailureRatePercent: int32;

  @doc("Cap on any hold's duration in minutes (5-240)")
  holdMaxMinutes: int32;

  @doc("Retries one decision may make (0-10)")
  maxRetriesPerTick: int32;

  @doc("Controller retries per failed agent run (0-3)")
  maxAutoRetriesPerFeature: int32;
}

@doc("One decision the fleet controller made, with its rationale")
model FleetControlDecision extends BaseEntity {
  @doc("What it changes")
  kind: FleetControlDecisionKind;

  @doc("Groups the decisions of one controller tick")
  batchId: string;

  @doc("Lifecycle state")
  status: FleetControlDecisionStatus;

  @doc("Mode in force when it was decided")
  mode: FleetControllerMode;

  @doc("The model's rationale, or the deterministic reason for NoAction, Rejected, Stale or Failed")
  rationale: string;

  @doc("Fingerprint of the fleet evidence the decision was made against")
  evidenceFingerprint: string;

  @doc("Queued feature ids in the chosen admission order (AdmissionOrder)")
  admissionOrder?: string[];

  @doc("Hold written by this decision (Hold)")
  holdId?: string;

  @doc("Scope a Hold decision parks")
  holdScope?: FleetHoldScope;

  @doc("Agent type a Hold decision parks, when its scope is AgentType")
  holdAgentType?: AgentType;

  @doc("Repository a Hold decision parks, when its scope is Repository")
  holdRepositoryPath?: string;

  @doc("Minutes a Hold decision asked for (capped by holdMaxMinutes)")
  holdMinutes?: int32;

  @doc("Crashed features chosen for retry (Retry)")
  retryFeatureIds?: string[];

  @doc("Agent runs those retries restart, one per feature, in the same order")
  retryAgentRunIds?: string[];

  @doc("JSON summary of what a retry restarted, skipped and why the batch was blocked")
  retryResult?: string;

  @doc("Validator reason or error class name")
  failureReason?: string;

  @doc("When it was enforced")
  appliedAt?: utcDateTime;

  @doc("When an AdmissionOrder plan stops applying")
  expiresAt?: utcDateTime;

  @doc("When a person overrode it")
  overriddenAt?: utcDateTime;
}

@doc("A time-capped hold the fleet controller placed on one agent type or repository")
model FleetAdmissionHold extends BaseEntity {
  @doc("What the hold parks")
  scope: FleetHoldScope;

  @doc("Set when scope is AgentType")
  agentType?: AgentType;

  @doc("Set when scope is Repository")
  repositoryPath?: string;

  @doc("Rationale shown to the user")
  reason: string;

  @doc("Decision that placed it")
  decisionId: string;

  @doc("Hard end, at most holdMaxMinutes after createdAt")
  expiresAt: utcDateTime;

  @doc("When a person lifted it")
  liftedAt?: utcDateTime;
}
