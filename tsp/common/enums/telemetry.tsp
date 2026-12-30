/**
 * @module Shep.Common.Enums.Telemetry
 *
 * Enums for opt-out usage metrics (spec 133). Event names are an enum so no
 * component compares or emits a raw event string.
 */
/**
 * Usage events Shep records. Values are the event names sent to the
 * analytics backend. None of them carries prompts, code, paths, repository or
 * branch names, feature titles or error messages.
 */
@doc("Usage event recorded by Shep's opt-out telemetry")
enum TelemetryEvent {
  @doc("Once a day per install: version, platform, configured agent, counts")
  InstallHeartbeat: "install.heartbeat",

  @doc("A CLI command ran (command path only, never arguments)")
  CliCommand: "cli.command",

  @doc("A web area was viewed (route template, never ids)")
  WebAreaViewed: "web.area.viewed",

  @doc("A feature was created")
  FeatureCreated: "feature.created",

  @doc("A feature agent run reached a terminal status")
  FeatureRunFinished: "feature.run.finished",

  @doc("A pull request was opened for a feature")
  PrOpened: "pr.opened",

  @doc("A feature's pull request was merged")
  PrMerged: "pr.merged",

  @doc("An agent decision was answered by a person or the supervisor")
  DecisionAnswered: "decision.answered",

  @doc("An agent-asked decision reached its deadline and the recommendation was applied")
  DecisionDefaulted: "decision.defaulted",

  @doc("A web onboarding step was shown or completed")
  OnboardingStep: "onboarding.step",

  @doc("An unhandled error: error class and a hash of its source frame, no message")
  ErrorUnhandled: "error.unhandled",

  @doc("Self-learning filed a learned-harness candidate (origin, component kinds and counts)")
  HarnessCandidateProposed: "harness.candidate.proposed",

  @doc("A learned-harness version was adopted, by a person or by the adoption policy")
  HarnessVersionAdopted: "harness.version.adopted",

  @doc("A person rejected a learned-harness candidate")
  HarnessVersionRejected: "harness.version.rejected",

  @doc("A person rolled the learned harness back to the previous version")
  HarnessVersionRolledBack: "harness.version.rolled-back",

  @doc("An adopted learned-harness version regressed against its parent; rolled back automatically or asked")
  HarnessRegressionDetected: "harness.version.regression-detected",

  @doc("A Reflect or Explore refinement finished (mode, status, k, rollouts, sessions)")
  HarnessRefinementFinished: "harness.refinement.finished",

  @doc("The fleet circuit breaker recorded a trip (trigger, evaluation source, whether the queue was paused)")
  FleetBreakerTripped: "fleet.breaker.tripped",

  @doc("An independent audit of an automatic approval finished (mechanism, gate, verdict, independence, duration bucket)")
  ApprovalAuditCompleted: "approval.audit.completed",

  @doc("The fleet controller finished a tick (kind, status, mode and counts only)")
  FleetControllerDecided: "fleet.controller.decided",

  @doc("A browser sign-in through OpenID Connect ended (outcome and whether a group was required only)")
  WebSsoSignIn: "web.sso.signin",
}

/**
 * Why telemetry is off. Environment reasons take precedence over the user's
 * own choice.
 */
@doc("Reason telemetry is disabled")
enum TelemetryDisabledReason {
  @doc("The CI environment variable is set")
  Ci: "ci",

  @doc("DO_NOT_TRACK is set")
  DoNotTrack: "do-not-track",

  @doc("SHEP_TELEMETRY_DISABLED is set")
  EnvDisabled: "env-disabled",

  @doc("Running under a test runner")
  Test: "test",

  @doc("The user turned telemetry off")
  UserOptOut: "user-opt-out",
}

/**
 * The kind of Shep process that recorded an event.
 */
@doc("Process that recorded a telemetry event")
enum TelemetryProcessKind {
  @doc("A CLI invocation")
  Cli: "cli",

  @doc("The background daemon (also serves the web UI)")
  Daemon: "daemon",

  @doc("A feature-agent worker")
  Worker: "worker",
}

/**
 * Web onboarding steps reported by the onboarding.step event.
 */
@doc("Web onboarding step")
enum OnboardingStep {
  @doc("Agent selection and setup")
  AgentSetup: "agent-setup",

  @doc("The add-a-project screen")
  AddProject: "add-project",

  @doc("A project folder was added")
  ProjectAdded: "project-added",

  @doc("The user started from a prompt")
  StartFromPrompt: "start-from-prompt",

  @doc("The telemetry notice")
  TelemetryNotice: "telemetry-notice",
}

/**
 * How a web single sign-on attempt ended, reported by the web.sso.signin event.
 */
@doc("Outcome of a web single sign-on attempt")
enum SsoSignInOutcome {
  @doc("The provider authenticated the user and a session was created")
  Succeeded: "succeeded",

  @doc("The user was authenticated but is not in the required group")
  DeniedGroup: "denied-group",

  @doc("The sign-in flow failed (provider error, state or nonce mismatch, expired flow)")
  Failed: "failed",
}
