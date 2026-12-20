/**
 * Settings Database Mapper
 *
 * Maps between Settings domain objects and SQLite database rows.
 *
 * Mapping Rules:
 * - TypeScript objects (camelCase) ↔ SQL columns (snake_case)
 * - Nested objects flattened to columns (e.g., models.analyze → model_analyze)
 * - Booleans stored as INTEGER (0 = false, 1 = true)
 * - Dates stored as ISO 8601 strings
 * - Optional fields stored as NULL when missing
 */

import type {
  Settings,
  SkillInjectionConfig,
  SkillSource,
  MessagingConfig,
  MessagingPlatformConfig,
  WorktreeConfig,
  AdaptiveModelConfig,
  HarnessConfig,
  FleetQueuePause,
  FleetBreakerTrip,
} from '../../../../domain/generated/output.js';
import { createDefaultSettings } from '../../../../domain/factories/settings-defaults.factory.js';
import { normalizeWorktreeConfig } from '../../../../domain/shared/worktree-config.js';
import { parseAgentEffort } from '../../../../domain/shared/agent-effort.js';
import { getAgentDescriptor } from '../../../../domain/shared/agent-catalog.js';
import { resolveHarnessConfig } from '../../../../domain/harness/harness-config.js';
import { resolveConfiguredMaxParallelFeatures } from '../../../../domain/shared/parallel-feature-limit.js';
import {
  type AgentType,
  type AgentAuthMethod,
  type EditorType,
  type Language,
  type SecurityMode,
  type TerminalType,
  type DefaultHomePage,
  type WhatsAppConfig,
  type WhatsAppAdapterKind,
  type WhatsAppConnectionStatus,
} from '../../../../domain/generated/output.js';

/**
 * Value written to the legacy `sys_auto_update` column (NOT NULL, no default).
 * 1 matches what the removed `autoUpdate` setting defaulted to, so older builds
 * reading the column see their usual value.
 */
const LEGACY_SYS_AUTO_UPDATE = 1;

/**
 * Database row type matching the settings table schema.
 * Uses snake_case column names with flattened nested objects.
 */
import {
  telemetryFromRow,
  telemetryToRow,
  type SettingsTelemetryRow,
} from './settings-telemetry.mapper.js';
import {
  learningFromRow,
  learningToRow,
  type SettingsLearningRow,
} from './settings-learning.mapper.js';
import {
  approvalAuditFromRow,
  approvalAuditToRow,
  type SettingsApprovalAuditRow,
} from './settings-approval-audit.mapper.js';

export interface SettingsRow
  extends SettingsTelemetryRow,
    SettingsLearningRow,
    SettingsApprovalAuditRow {
  // Base entity
  id: string;
  created_at: string;
  updated_at: string;

  // ModelConfiguration (models.*)
  // Legacy columns kept for backward compat; model_default is the source of truth after migration 024.
  model_analyze: string;
  model_requirements: string;
  model_plan: string;
  model_implement: string;
  model_default: string;
  // AdaptiveModelConfig (models.adaptive.*) — added in migration 142.
  // The three override columns are nullable: NULL means "derive this tier from
  // the pinned model's family" rather than "use an empty model id".
  model_adaptive_enabled: number;
  model_adaptive_high: string | null;
  model_adaptive_medium: string | null;
  model_adaptive_low: string | null;
  // ModelConfiguration.effort — added in migration 147. NULL = agent default.
  model_effort: string | null;

  // UserProfile (user.*) - all nullable except language
  user_name: string | null;
  user_email: string | null;
  user_github_username: string | null;
  user_preferred_language: string;

  // EnvironmentConfig (environment.*)
  env_default_editor: string;
  env_shell_preference: string;
  env_terminal_preference: string;

  // SystemConfig (system.*)
  /**
   * Legacy NOT NULL column of the removed `system.autoUpdate` setting (spec 135).
   * Always written as LEGACY_SYS_AUTO_UPDATE and never read.
   */
  sys_auto_update: number;
  sys_log_level: string;

  // AgentConfig (agent.*)
  agent_type: string;
  agent_auth_method: string;
  agent_token: string | null;

  // NotificationPreferences (notifications.*)
  notif_in_app_enabled: number; // Boolean stored as INTEGER
  notif_browser_enabled: number;
  notif_desktop_enabled: number;
  notif_evt_agent_started: number;
  notif_evt_phase_completed: number;
  notif_evt_waiting_approval: number;
  notif_evt_agent_completed: number;
  notif_evt_agent_failed: number;
  notif_evt_pr_merged: number;
  notif_evt_pr_closed: number;
  notif_evt_pr_checks_passed: number;
  notif_evt_pr_checks_failed: number;
  notif_evt_pr_blocked: number;
  notif_evt_merge_review_ready: number;
  notif_evt_workflow_started: number;
  notif_evt_workflow_completed: number;
  notif_evt_workflow_failed: number;
  notif_evt_fleet_breaker_tripped: number;

  // WorkflowConfig (workflow.*)
  workflow_open_pr_on_impl_complete: number;

  // WorkflowConfig CI settings (workflow.ci*)
  ci_max_fix_attempts: number | null;
  workflow_decision_default_timeout_minutes: number | null;
  ci_watch_timeout_ms: number | null;
  ci_log_max_chars: number | null;
  ci_watch_enabled: number;

  // WorkflowConfig parallel-feature cap (workflow.maxParallelFeatures; 0 = unlimited)
  workflow_max_parallel_features: number;

  // WorkflowConfig admission-queue pause (workflow.queuePaused; NULL = draining)
  workflow_queue_pause: string | null;

  // WorkflowConfig breaker acknowledgement (workflow.breakerAcknowledgedAt; NULL = never)
  workflow_breaker_acknowledged_at: string | null;

  // WorkflowConfig breaker auto-pause switch (workflow.circuitBreakerAutoPauseQueue;
  // NULL = never chosen, which resolves to the default, on — spec 152)
  workflow_circuit_breaker_auto_pause_queue: number | null;

  // WorkflowConfig recorded breaker trip (workflow.breakerTrip, JSON; NULL = none)
  workflow_breaker_trip: string | null;

  // WorkflowConfig per-stage timeouts (workflow.stageTimeouts.*)
  stage_timeout_analyze_ms: number | null;
  stage_timeout_requirements_ms: number | null;
  stage_timeout_research_ms: number | null;
  stage_timeout_plan_ms: number | null;
  stage_timeout_implement_ms: number | null;
  stage_timeout_fast_implement_ms: number | null;
  stage_timeout_merge_ms: number | null;

  // WorkflowConfig analyze-repo timeouts (workflow.analyzeRepoTimeouts.*)
  analyze_repo_timeout_analyze_ms: number | null;

  // Onboarding
  onboarding_complete: number;

  // ApprovalGateDefaults (workflow.approvalGateDefaults.*)
  approval_gate_allow_prd: number;
  approval_gate_allow_plan: number;
  approval_gate_allow_merge: number;
  approval_gate_push_on_impl_complete: number;

  // WorkflowConfig evidence settings (workflow.*)
  workflow_enable_evidence: number;
  workflow_commit_evidence: number;
  hide_ci_status: number;
  default_mode: string;

  // FeatureFlags (featureFlags.*)
  feature_flag_env_deploy: number;
  feature_flag_debug: number;
  feature_flag_react_file_manager: number;
  feature_flag_projects: number;
  feature_flag_code_review: number;
  feature_flag_collaboration: number;
  feature_flag_bedrock_integration: number;
  feature_flag_whatsapp_dispatch: number;
  feature_flag_aspm: number;
  feature_flag_clusters: number;
  feature_flag_scheduled_workflows: number;
  feature_flag_github_import?: number;
  // Query-aware harness flag (migration 151)
  feature_flag_query_aware_harness?: number;
  // Software-factory area flags (spec 135, migration 169)
  feature_flag_spaces: number;
  feature_flag_trackers: number;
  feature_flag_knowledge: number;
  feature_flag_signals: number;
  feature_flag_opportunities: number;
  feature_flag_feedback: number;
  feature_flag_discovery: number;
  feature_flag_incidents: number;
  feature_flag_outcomes: number;
  feature_flag_docs_first: number;
  feature_flag_autopilot: number;
  feature_flag_factory: number;
  // SDLC board flag (spec 140, migration 171)
  feature_flag_sdlc_board: number;
  // Agent coordination flag (spec 141, migration 172)
  feature_flag_agent_coordination: number;
  // Self-learning harness flag (spec 150, migration 174)
  feature_flag_self_learning?: number;
  // Independent approval audit flag (spec 154, migration 179)
  feature_flag_approval_audit?: number;
  // Autonomous fleet controller flag (spec 155, migration 181)
  feature_flag_fleet_controller?: number;
  // Interactive agent config (added in migration 046)
  interactive_agent_enabled: number;
  interactive_agent_auto_timeout_minutes: number;
  interactive_agent_max_concurrent_sessions: number;

  // Auto-archive config (added in migration 049)
  auto_archive_delay_minutes: number;

  // FAB layout config (added in migration 050)
  fab_position_swapped: number;

  // Exploration max iterations (added in migration 053)
  exploration_max_iterations: number | null;

  // Skill injection config (added in migration 051)
  skill_injection_enabled: number;
  skill_injection_skills: string | null;

  // Default home page (added in migration 095)
  default_home_page: string;

  // WhatsApp integration config (added in migration 107, spec 101)
  whatsapp_enabled: number;
  whatsapp_adapter: string;
  whatsapp_linked_number: string | null;
  whatsapp_status: string | null;
  whatsapp_allowed_numbers: string | null; // JSON array of E.164 strings
  whatsapp_cloud_api_phone_number_id: string | null;
  whatsapp_cloud_api_access_token: string | null;
  whatsapp_cloud_api_verify_token: string | null;
  whatsapp_cloud_api_app_secret: string | null;

  // SecurityConfig (added in migration 120, spec 083)
  security_mode: string;
  security_last_evaluation_at: string | null;
  security_policy_source: string | null;

  // HarnessConfig as JSON (migration 151) — NULL means all defaults
  harness_config?: string | null;

  // WorktreeConfig (added in migration 139) — NULL means built-in `git worktree add`
  worktree_create_command: string | null;
  worktree_post_create_command: string | null;
  worktree_command_timeout_ms: number | null;

  // Messaging remote control config (added in migration 056)
  messaging_enabled: number;
  messaging_gateway_url: string | null;
  messaging_device_id: string | null;
  messaging_gateway_client_id: string | null;
  messaging_debounce_ms: number | null;
  messaging_chat_buffer_ms: number | null;

  messaging_telegram_enabled: number;
  messaging_telegram_paired: number;
  messaging_telegram_chat_id: string | null;
  messaging_telegram_route_id: string | null;
  messaging_telegram_route_token: string | null;
  messaging_telegram_public_url: string | null;
  messaging_telegram_bot_token: string | null;
  messaging_telegram_pending_code: string | null;
  messaging_telegram_pending_expires_at: string | null;

  messaging_whatsapp_enabled: number;
  messaging_whatsapp_paired: number;
  messaging_whatsapp_chat_id: string | null;
  messaging_whatsapp_route_id: string | null;
  messaging_whatsapp_route_token: string | null;
  messaging_whatsapp_public_url: string | null;
  messaging_whatsapp_bot_token: string | null;
  messaging_whatsapp_pending_code: string | null;
  messaging_whatsapp_pending_expires_at: string | null;
}

/**
 * Maps Settings domain object to database row.
 * Flattens nested objects and converts types for SQL storage.
 *
 * @param settings - Settings domain object
 * @returns Database row object with snake_case columns
 */
export function toDatabase(settings: Settings): SettingsRow {
  return {
    // Base entity
    id: settings.id,
    created_at:
      settings.createdAt instanceof Date ? settings.createdAt.toISOString() : settings.createdAt,
    updated_at:
      settings.updatedAt instanceof Date ? settings.updatedAt.toISOString() : settings.updatedAt,

    // ModelConfiguration (legacy columns kept for backward compat; model_default is the source of truth)
    model_analyze: settings.models.default,
    model_requirements: settings.models.default,
    model_plan: settings.models.default,
    model_implement: settings.models.default,
    model_default: settings.models.default,
    ...adaptiveModelsToRow(settings.models.adaptive),
    model_effort: settings.models.effort ?? null,

    // UserProfile (optional fields → NULL, language defaults to 'en')
    user_name: settings.user.name ?? null,
    user_email: settings.user.email ?? null,
    user_github_username: settings.user.githubUsername ?? null,
    user_preferred_language: settings.user.preferredLanguage ?? 'en',

    // EnvironmentConfig
    env_default_editor: settings.environment.defaultEditor,
    env_shell_preference: settings.environment.shellPreference,
    env_terminal_preference: settings.environment.terminalPreference,

    // SystemConfig
    sys_auto_update: LEGACY_SYS_AUTO_UPDATE,
    sys_log_level: settings.system.logLevel,

    // AgentConfig (optional token → NULL)
    agent_type: settings.agent.type,
    agent_auth_method: settings.agent.authMethod,
    agent_token: settings.agent.token ?? null,

    // NotificationPreferences (boolean → 0/1)
    notif_in_app_enabled: settings.notifications.inApp.enabled ? 1 : 0,
    notif_browser_enabled: settings.notifications.browser.enabled ? 1 : 0,
    notif_desktop_enabled: settings.notifications.desktop.enabled ? 1 : 0,
    notif_evt_agent_started: settings.notifications.events.agentStarted ? 1 : 0,
    notif_evt_phase_completed: settings.notifications.events.phaseCompleted ? 1 : 0,
    notif_evt_waiting_approval: settings.notifications.events.waitingApproval ? 1 : 0,
    notif_evt_agent_completed: settings.notifications.events.agentCompleted ? 1 : 0,
    notif_evt_agent_failed: settings.notifications.events.agentFailed ? 1 : 0,
    notif_evt_pr_merged: settings.notifications.events.prMerged ? 1 : 0,
    notif_evt_pr_closed: settings.notifications.events.prClosed ? 1 : 0,
    notif_evt_pr_checks_passed: settings.notifications.events.prChecksPassed ? 1 : 0,
    notif_evt_pr_checks_failed: settings.notifications.events.prChecksFailed ? 1 : 0,
    notif_evt_pr_blocked: settings.notifications.events.prBlocked ? 1 : 0,
    notif_evt_merge_review_ready: settings.notifications.events.mergeReviewReady ? 1 : 0,
    notif_evt_workflow_started: settings.notifications.events.workflowStarted ? 1 : 0,
    notif_evt_workflow_completed: settings.notifications.events.workflowCompleted ? 1 : 0,
    notif_evt_workflow_failed: settings.notifications.events.workflowFailed ? 1 : 0,
    // Optional with a default of on, so an absent value is NOT read as off.
    notif_evt_fleet_breaker_tripped:
      settings.notifications.events.fleetBreakerTripped !== false ? 1 : 0,

    // WorkflowConfig (boolean → INTEGER)
    workflow_open_pr_on_impl_complete: settings.workflow.openPrOnImplementationComplete ? 1 : 0,

    // WorkflowConfig CI settings (optional number → INTEGER | null)
    ci_max_fix_attempts: settings.workflow.ciMaxFixAttempts ?? null,
    workflow_decision_default_timeout_minutes:
      settings.workflow.decisionDefaultTimeoutMinutes ?? null,
    ci_watch_timeout_ms: settings.workflow.ciWatchTimeoutMs ?? null,
    ci_log_max_chars: settings.workflow.ciLogMaxChars ?? null,
    ci_watch_enabled: settings.workflow.ciWatchEnabled !== false ? 1 : 0,
    // The user's own ceiling, stored exactly as configured. Deliberately NOT
    // resolveMaxParallelFeatures: that applies the pause and yields 0, which
    // would overwrite the user's choice with "unlimited" and leave `fleet
    // resume` with nothing to restore.
    workflow_max_parallel_features: resolveConfiguredMaxParallelFeatures(settings),

    // The pause record, as JSON. Deliberately NOT derived from
    // resolveMaxParallelFeatures: the user's ceiling is stored untouched beside
    // it, so resuming restores the number they configured.
    workflow_queue_pause: settings.workflow.queuePaused
      ? JSON.stringify({
          ...settings.workflow.queuePaused,
          pausedAt: serializeIsoLike(settings.workflow.queuePaused.pausedAt),
        })
      : null,

    // When the user last acknowledged a trip. NULL (never) means the breaker
    // judges the whole rolling window, which is how it behaved before this
    // column existed.
    workflow_breaker_acknowledged_at: serializeIsoLike(settings.workflow.breakerAcknowledgedAt),

    // Whether a trip parks the admission queue. NULL when the install has never
    // chosen, which resolves to the default (on, spec 152); an explicit 0 stays off.
    workflow_circuit_breaker_auto_pause_queue:
      settings.workflow.circuitBreakerAutoPauseQueue === undefined
        ? null
        : settings.workflow.circuitBreakerAutoPauseQueue
          ? 1
          : 0,

    // The recorded breaker trip, as JSON. Only the guarded recordBreakerTrip
    // write sets this column after initialization; update() never writes it.
    workflow_breaker_trip: settings.workflow.breakerTrip
      ? JSON.stringify({
          ...settings.workflow.breakerTrip,
          trippedAt: serializeIsoLike(settings.workflow.breakerTrip.trippedAt),
        })
      : null,

    // WorkflowConfig per-stage timeouts (optional number → INTEGER | null)
    stage_timeout_analyze_ms: settings.workflow.stageTimeouts?.analyzeMs ?? null,
    stage_timeout_requirements_ms: settings.workflow.stageTimeouts?.requirementsMs ?? null,
    stage_timeout_research_ms: settings.workflow.stageTimeouts?.researchMs ?? null,
    stage_timeout_plan_ms: settings.workflow.stageTimeouts?.planMs ?? null,
    stage_timeout_implement_ms: settings.workflow.stageTimeouts?.implementMs ?? null,
    stage_timeout_fast_implement_ms: settings.workflow.stageTimeouts?.fastImplementMs ?? null,
    stage_timeout_merge_ms: settings.workflow.stageTimeouts?.mergeMs ?? null,

    // WorkflowConfig analyze-repo timeouts (optional number → INTEGER | null)
    analyze_repo_timeout_analyze_ms: settings.workflow.analyzeRepoTimeouts?.analyzeMs ?? null,

    // WorkflowConfig evidence settings (boolean → INTEGER)
    workflow_enable_evidence: settings.workflow.enableEvidence ? 1 : 0,
    workflow_commit_evidence: settings.workflow.commitEvidence ? 1 : 0,
    hide_ci_status: settings.workflow.hideCiStatus !== false ? 1 : 0,
    default_mode: settings.workflow.defaultMode ?? 'Fast',

    // Onboarding (boolean → INTEGER)
    onboarding_complete: settings.onboardingComplete ? 1 : 0,

    // ApprovalGateDefaults (boolean → INTEGER)
    approval_gate_allow_prd: settings.workflow.approvalGateDefaults.allowPrd ? 1 : 0,
    approval_gate_allow_plan: settings.workflow.approvalGateDefaults.allowPlan ? 1 : 0,
    approval_gate_allow_merge: settings.workflow.approvalGateDefaults.allowMerge ? 1 : 0,
    approval_gate_push_on_impl_complete: settings.workflow.approvalGateDefaults
      .pushOnImplementationComplete
      ? 1
      : 0,

    // FeatureFlags (boolean → 0/1, defaults to 0 when featureFlags undefined)
    feature_flag_env_deploy: settings.featureFlags?.envDeploy ? 1 : 0,
    feature_flag_debug: settings.featureFlags?.debug ? 1 : 0,
    feature_flag_react_file_manager: settings.featureFlags?.reactFileManager ? 1 : 0,
    feature_flag_projects: settings.featureFlags?.projects ? 1 : 0,
    feature_flag_code_review: settings.featureFlags?.codeReview ? 1 : 0,
    feature_flag_collaboration: settings.featureFlags?.collaboration ? 1 : 0,
    feature_flag_bedrock_integration: settings.featureFlags?.bedrockIntegration ? 1 : 0,
    feature_flag_whatsapp_dispatch: settings.featureFlags?.whatsappDispatch ? 1 : 0,
    feature_flag_aspm: settings.featureFlags?.aspm ? 1 : 0,
    feature_flag_clusters: settings.featureFlags?.clusters ? 1 : 0,
    feature_flag_scheduled_workflows: settings.featureFlags?.scheduledWorkflows ? 1 : 0,
    feature_flag_github_import: settings.featureFlags?.githubImport !== false ? 1 : 0,
    feature_flag_query_aware_harness: settings.featureFlags?.queryAwareHarness ? 1 : 0,
    feature_flag_spaces: settings.featureFlags?.spaces ? 1 : 0,
    feature_flag_trackers: settings.featureFlags?.trackers ? 1 : 0,
    feature_flag_knowledge: settings.featureFlags?.knowledge ? 1 : 0,
    feature_flag_signals: settings.featureFlags?.signals ? 1 : 0,
    feature_flag_opportunities: settings.featureFlags?.opportunities ? 1 : 0,
    feature_flag_feedback: settings.featureFlags?.feedback ? 1 : 0,
    feature_flag_discovery: settings.featureFlags?.discovery ? 1 : 0,
    feature_flag_incidents: settings.featureFlags?.incidents ? 1 : 0,
    feature_flag_outcomes: settings.featureFlags?.outcomes ? 1 : 0,
    feature_flag_docs_first: settings.featureFlags?.docsFirst ? 1 : 0,
    feature_flag_autopilot: settings.featureFlags?.autopilot ? 1 : 0,
    feature_flag_factory: settings.featureFlags?.factory ? 1 : 0,
    feature_flag_sdlc_board: settings.featureFlags?.sdlcBoard ? 1 : 0,
    feature_flag_agent_coordination: settings.featureFlags?.agentCoordination ? 1 : 0,
    feature_flag_self_learning: settings.featureFlags?.selfLearning ? 1 : 0,
    feature_flag_approval_audit: settings.featureFlags?.approvalAudit ? 1 : 0,
    feature_flag_fleet_controller: settings.featureFlags?.fleetController ? 1 : 0,

    // InteractiveAgentConfig (boolean → 0/1, integer fields; defaults applied here)
    interactive_agent_enabled: (settings.interactiveAgent?.enabled ?? true) ? 1 : 0,
    interactive_agent_auto_timeout_minutes: settings.interactiveAgent?.autoTimeoutMinutes ?? 15,
    interactive_agent_max_concurrent_sessions:
      settings.interactiveAgent?.maxConcurrentSessions ?? 3,

    // Auto-archive config (default: 10 minutes)
    auto_archive_delay_minutes: settings.workflow.autoArchiveDelayMinutes ?? 10,

    // FAB layout config (default: not swapped)
    fab_position_swapped: (settings.fabLayout?.swapPosition ?? false) ? 1 : 0,

    // Exploration max iterations (default: 10)
    exploration_max_iterations: settings.workflow.explorationMaxIterations ?? null,

    // Skill injection config (default: disabled, no skills).
    // An explicitly emptied list is stored as '[]': NULL is reserved for "never
    // persisted", which fromDatabase answers with the default skill list.
    skill_injection_enabled: settings.workflow.skillInjection?.enabled ? 1 : 0,
    skill_injection_skills:
      settings.workflow.skillInjection?.skills != null
        ? JSON.stringify(settings.workflow.skillInjection.skills)
        : null,

    // Default home page (default: control-center)
    default_home_page: settings.defaultHomePage ?? 'control-center',

    // WhatsApp integration config (spec 101; optional secrets → NULL)
    whatsapp_enabled: settings.whatsapp?.enabled ? 1 : 0,
    whatsapp_adapter: settings.whatsapp?.adapter ?? 'baileys',
    whatsapp_linked_number: settings.whatsapp?.linkedNumber ?? null,
    whatsapp_status: settings.whatsapp?.status ?? null,
    whatsapp_allowed_numbers: settings.whatsapp?.allowedNumbers?.length
      ? JSON.stringify(settings.whatsapp.allowedNumbers)
      : null,
    whatsapp_cloud_api_phone_number_id: settings.whatsapp?.cloudApiPhoneNumberId ?? null,
    whatsapp_cloud_api_access_token: settings.whatsapp?.cloudApiAccessToken ?? null,
    whatsapp_cloud_api_verify_token: settings.whatsapp?.cloudApiVerifyToken ?? null,
    whatsapp_cloud_api_app_secret: settings.whatsapp?.cloudApiAppSecret ?? null,

    // SecurityConfig (default: Advisory mode, no evaluation yet)
    security_mode: settings.security?.mode ?? 'Advisory',
    security_last_evaluation_at: settings.security?.lastEvaluationAt ?? null,
    security_policy_source: settings.security?.policySource ?? null,

    // WorktreeConfig (migration 139) — normalized first so blank commands
    // persist as NULL and a cleared Settings input restores `git worktree add`.
    ...worktreeToRow(settings.worktree),

    // HarnessConfig (migration 151) — stored as JSON, normalized on read
    harness_config: settings.harness ? JSON.stringify(settings.harness) : null,

    // Messaging remote control (migration 056)
    ...messagingToRow(settings.messaging),

    // Telemetry preferences (migration 166)
    ...telemetryToRow(settings.telemetry),

    // LearningConfig (migration 174) — stored as JSON, resolved on read
    ...learningToRow(settings.learning),

    // ApprovalAuditConfig (migration 179) — stored as JSON, resolved on read
    ...approvalAuditToRow(settings.approvalAudit),
  };
}

/**
 * Build the WhatsAppConfig spread from DB row columns (spec 101).
 *
 * Always returns a `whatsapp` object so callers get a stable shape; required
 * fields fall back to their defaults (disabled, baileys adapter) and optional
 * secrets / runtime fields are omitted when NULL.
 */
function buildWhatsAppFromRow(row: SettingsRow): WhatsAppConfig {
  const allowedNumbers: string[] | undefined =
    row.whatsapp_allowed_numbers !== null
      ? (JSON.parse(row.whatsapp_allowed_numbers) as string[])
      : undefined;

  return {
    enabled: row.whatsapp_enabled === 1,
    adapter: (row.whatsapp_adapter ?? 'baileys') as WhatsAppAdapterKind,
    ...(row.whatsapp_linked_number !== null && { linkedNumber: row.whatsapp_linked_number }),
    ...(row.whatsapp_status !== null && {
      status: row.whatsapp_status as WhatsAppConnectionStatus,
    }),
    ...(allowedNumbers !== undefined && { allowedNumbers }),
    ...(row.whatsapp_cloud_api_phone_number_id !== null && {
      cloudApiPhoneNumberId: row.whatsapp_cloud_api_phone_number_id,
    }),
    ...(row.whatsapp_cloud_api_access_token !== null && {
      cloudApiAccessToken: row.whatsapp_cloud_api_access_token,
    }),
    ...(row.whatsapp_cloud_api_verify_token !== null && {
      cloudApiVerifyToken: row.whatsapp_cloud_api_verify_token,
    }),
    ...(row.whatsapp_cloud_api_app_secret !== null && {
      cloudApiAppSecret: row.whatsapp_cloud_api_app_secret,
    }),
  };
}

/**
 * Serialize WorktreeConfig into the snake_case DB row columns (migration 139).
 * Unset fields — including ones normalized away — are written as NULL.
 */
function worktreeToRow(
  worktree: WorktreeConfig | undefined
): Pick<
  SettingsRow,
  'worktree_create_command' | 'worktree_post_create_command' | 'worktree_command_timeout_ms'
> {
  const normalized = normalizeWorktreeConfig(worktree);
  return {
    worktree_create_command: normalized?.createCommand ?? null,
    worktree_post_create_command: normalized?.postCreateCommand ?? null,
    worktree_command_timeout_ms: normalized?.commandTimeoutMs ?? null,
  };
}

/**
 * Deserialize HarnessConfig from the JSON column (migration 151).
 *
 * Returns undefined when the column is NULL so `settings.harness` stays absent
 * until the user configures it. A stored value is normalized through
 * `resolveHarnessConfig`; unreadable JSON reads back as undefined (defaults)
 * instead of breaking every settings load.
 */
function harnessFromRow(row: SettingsRow): HarnessConfig | undefined {
  if (row.harness_config === null || row.harness_config === undefined) return undefined;
  try {
    return resolveHarnessConfig(JSON.parse(row.harness_config) as Partial<HarnessConfig>);
  } catch {
    return undefined;
  }
}

/**
 * Deserialize WorktreeConfig from the DB row (migration 139).
 *
 * Returns undefined when nothing is configured so `settings.worktree` stays
 * absent for the default built-in `git worktree add` flow — including for rows
 * written before the migration, where every column reads back as NULL.
 */
function worktreeFromRow(row: SettingsRow): WorktreeConfig | undefined {
  return normalizeWorktreeConfig({
    ...(row.worktree_create_command !== null &&
      row.worktree_create_command !== undefined && {
        createCommand: row.worktree_create_command,
      }),
    ...(row.worktree_post_create_command !== null &&
      row.worktree_post_create_command !== undefined && {
        postCreateCommand: row.worktree_post_create_command,
      }),
    ...(row.worktree_command_timeout_ms !== null &&
      row.worktree_command_timeout_ms !== undefined && {
        commandTimeoutMs: row.worktree_command_timeout_ms,
      }),
  });
}

/**
 * Serialize AdaptiveModelConfig into its snake_case DB columns (migration 142).
 *
 * A blank override string is stored as NULL: "" is not a model id, and NULL is
 * what makes the resolver derive the tier from the pinned model's family.
 */
function adaptiveModelsToRow(
  adaptive: AdaptiveModelConfig | undefined
): Pick<
  SettingsRow,
  'model_adaptive_enabled' | 'model_adaptive_high' | 'model_adaptive_medium' | 'model_adaptive_low'
> {
  const trimmed = (value: string | undefined): string | null => {
    const next = value?.trim();
    if (!next) return null;
    return next;
  };

  return {
    model_adaptive_enabled: adaptive?.enabled ? 1 : 0,
    model_adaptive_high: trimmed(adaptive?.high),
    model_adaptive_medium: trimmed(adaptive?.medium),
    model_adaptive_low: trimmed(adaptive?.low),
  };
}

/**
 * Deserialize AdaptiveModelConfig from the DB row (migration 142).
 *
 * Returns undefined when the feature is off AND no tier override is stored, so
 * `settings.models` keeps its pre-migration shape for every untouched
 * installation. An explicit `enabled: false` alongside a stored override still
 * round-trips, because the user may configure tiers before switching the mode
 * on.
 */
function adaptiveModelsFromRow(row: SettingsRow): AdaptiveModelConfig | undefined {
  const enabled = row.model_adaptive_enabled === 1;
  const high = row.model_adaptive_high ?? undefined;
  const medium = row.model_adaptive_medium ?? undefined;
  const low = row.model_adaptive_low ?? undefined;

  if (!enabled && !high && !medium && !low) return undefined;

  return {
    enabled,
    ...(high !== undefined && { high }),
    ...(medium !== undefined && { medium }),
    ...(low !== undefined && { low }),
  };
}

/**
 * Serialize MessagingConfig into the snake_case DB row columns.
 * An undefined config writes zeros/nulls so the row is valid.
 */
function messagingToRow(
  messaging: MessagingConfig | undefined
): Pick<
  SettingsRow,
  | 'messaging_enabled'
  | 'messaging_gateway_url'
  | 'messaging_device_id'
  | 'messaging_gateway_client_id'
  | 'messaging_debounce_ms'
  | 'messaging_chat_buffer_ms'
  | 'messaging_telegram_enabled'
  | 'messaging_telegram_paired'
  | 'messaging_telegram_chat_id'
  | 'messaging_telegram_route_id'
  | 'messaging_telegram_route_token'
  | 'messaging_telegram_public_url'
  | 'messaging_telegram_bot_token'
  | 'messaging_telegram_pending_code'
  | 'messaging_telegram_pending_expires_at'
  | 'messaging_whatsapp_enabled'
  | 'messaging_whatsapp_paired'
  | 'messaging_whatsapp_chat_id'
  | 'messaging_whatsapp_route_id'
  | 'messaging_whatsapp_route_token'
  | 'messaging_whatsapp_public_url'
  | 'messaging_whatsapp_bot_token'
  | 'messaging_whatsapp_pending_code'
  | 'messaging_whatsapp_pending_expires_at'
> {
  const tg = messaging?.telegram;
  const wa = messaging?.whatsapp;
  return {
    messaging_enabled: messaging?.enabled ? 1 : 0,
    messaging_gateway_url: messaging?.gatewayUrl ?? null,
    messaging_device_id: messaging?.deviceId ?? null,
    messaging_gateway_client_id: messaging?.gatewayClientId ?? null,
    messaging_debounce_ms: messaging?.debounceMs ?? null,
    messaging_chat_buffer_ms: messaging?.chatBufferMs ?? null,

    messaging_telegram_enabled: tg?.enabled ? 1 : 0,
    messaging_telegram_paired: tg?.paired ? 1 : 0,
    messaging_telegram_chat_id: tg?.chatId ?? null,
    messaging_telegram_route_id: tg?.routeId ?? null,
    messaging_telegram_route_token: tg?.routeToken ?? null,
    messaging_telegram_public_url: tg?.publicUrl ?? null,
    messaging_telegram_bot_token: tg?.botToken ?? null,
    messaging_telegram_pending_code: tg?.pendingPairingCode ?? null,
    messaging_telegram_pending_expires_at: serializeIsoLike(tg?.pendingPairingExpiresAt),

    messaging_whatsapp_enabled: wa?.enabled ? 1 : 0,
    messaging_whatsapp_paired: wa?.paired ? 1 : 0,
    messaging_whatsapp_chat_id: wa?.chatId ?? null,
    messaging_whatsapp_route_id: wa?.routeId ?? null,
    messaging_whatsapp_route_token: wa?.routeToken ?? null,
    messaging_whatsapp_public_url: wa?.publicUrl ?? null,
    messaging_whatsapp_bot_token: wa?.botToken ?? null,
    messaging_whatsapp_pending_code: wa?.pendingPairingCode ?? null,
    messaging_whatsapp_pending_expires_at: serializeIsoLike(wa?.pendingPairingExpiresAt),
  };
}

/**
 * The generated TypeSpec type for `pendingPairingExpiresAt` is `any` because
 * TypeSpec emitted a loose shape for this `utcDateTime` field. Callers pass
 * either a Date or an ISO string; we normalize both to a string for storage.
 */
function serializeIsoLike(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value;
  return String(value);
}

/**
 * Build the stageTimeouts spread from DB row columns.
 * Returns `{ stageTimeouts: { ... } }` when at least one column is non-null,
 * or an empty object `{}` when all are null (so the field stays undefined).
 */
function buildStageTimeoutsFromRow(
  row: SettingsRow
): { stageTimeouts: Record<string, number> } | Record<string, never> {
  const entries: [string, number][] = [];
  if (row.stage_timeout_analyze_ms !== null)
    entries.push(['analyzeMs', row.stage_timeout_analyze_ms]);
  if (row.stage_timeout_requirements_ms !== null)
    entries.push(['requirementsMs', row.stage_timeout_requirements_ms]);
  if (row.stage_timeout_research_ms !== null)
    entries.push(['researchMs', row.stage_timeout_research_ms]);
  if (row.stage_timeout_plan_ms !== null) entries.push(['planMs', row.stage_timeout_plan_ms]);
  if (row.stage_timeout_implement_ms !== null)
    entries.push(['implementMs', row.stage_timeout_implement_ms]);
  if (row.stage_timeout_fast_implement_ms !== null)
    entries.push(['fastImplementMs', row.stage_timeout_fast_implement_ms]);
  if (row.stage_timeout_merge_ms !== null) entries.push(['mergeMs', row.stage_timeout_merge_ms]);

  if (entries.length === 0) return {};
  return { stageTimeouts: Object.fromEntries(entries) };
}

/**
 * Build the analyzeRepoTimeouts spread from DB row columns.
 * Returns `{ analyzeRepoTimeouts: { ... } }` when the column is non-null,
 * or an empty object `{}` when null (so the field stays undefined).
 */
function buildAnalyzeRepoTimeoutsFromRow(
  row: SettingsRow
): { analyzeRepoTimeouts: Record<string, number> } | Record<string, never> {
  if (row.analyze_repo_timeout_analyze_ms === null) return {};
  return { analyzeRepoTimeouts: { analyzeMs: row.analyze_repo_timeout_analyze_ms } };
}

/**
 * Build the skillInjection spread from DB row columns.
 * Returns `{ skillInjection: { ... } }` when the enabled flag or skills JSON is present,
 * or an empty object `{}` when both are default/null (so the field stays undefined).
 */
function buildSkillInjectionFromRow(
  row: SettingsRow
): { skillInjection: SkillInjectionConfig } | Record<string, never> {
  const hasSkills = row.skill_injection_skills !== null;
  const isEnabled = row.skill_injection_enabled === 1;

  if (!isEnabled && !hasSkills) return {};

  const skills: SkillSource[] = hasSkills
    ? JSON.parse(row.skill_injection_skills!)
    : (createDefaultSettings().workflow.skillInjection?.skills ?? []);

  return {
    skillInjection: {
      enabled: isEnabled,
      skills,
    },
  };
}

/**
 * Build the queuePaused spread from the DB row column.
 *
 * Returns `{ queuePaused: { ... } }` while the admission queue is parked, or an
 * empty object `{}` when the column is NULL — absence IS "draining", so there is
 * no boolean to fall out of sync with the reason it carries.
 *
 * A column that cannot be parsed is treated as NOT paused, and that direction is
 * deliberate: a corrupt value must not leave a fleet permanently parked with no
 * way for the user to see why.
 */
function buildQueuePauseFromRow(
  row: SettingsRow
): { queuePaused: FleetQueuePause } | Record<string, never> {
  const parsed = parseJsonObjectColumn<FleetQueuePause>(row.workflow_queue_pause);
  if (!parsed) return {};

  return {
    queuePaused: {
      pausedAt: parsed.pausedAt ?? new Date(0).toISOString(),
      reason: parsed.reason ?? 'Admission queue paused',
    },
  };
}

/**
 * Build the breakerTrip spread from the DB row column (spec 152).
 *
 * A trip without a readable timestamp, reason or trigger is treated as absent:
 * an unreadable record must not leave a trip that can never be acknowledged.
 */
function buildBreakerTripFromRow(
  row: SettingsRow
): { breakerTrip: FleetBreakerTrip } | Record<string, never> {
  const parsed = parseJsonObjectColumn<FleetBreakerTrip>(row.workflow_breaker_trip);
  if (!parsed?.trippedAt || !parsed.reason || !parsed.trigger) return {};
  return {
    breakerTrip: { trippedAt: parsed.trippedAt, reason: parsed.reason, trigger: parsed.trigger },
  };
}

/** Parse a JSON-object TEXT column; NULL, empty or malformed values read as undefined. */
function parseJsonObjectColumn<T>(raw: string | null | undefined): Partial<T> | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  try {
    const parsed = JSON.parse(raw) as Partial<T> | null;
    return parsed && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Maps database row to Settings domain object.
 * Reconstructs nested objects and converts types from SQL.
 *
 * @param row - Database row with snake_case columns
 * @returns Settings domain object with camelCase properties
 */
export function fromDatabase(row: SettingsRow): Settings {
  const worktree = worktreeFromRow(row);
  const harness = harnessFromRow(row);
  const learning = learningFromRow(row);
  const approvalAudit = approvalAuditFromRow(row);
  const adaptive = adaptiveModelsFromRow(row);
  const effort = parseAgentEffort(row.model_effort);

  return {
    // Base entity
    id: row.id,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),

    // ModelConfiguration — model_default is the source of truth (added in migration 024)
    models: {
      default: row.model_default,
      ...(effort !== undefined && { effort }),
      ...(adaptive !== undefined && { adaptive }),
    },

    // UserProfile (NULL → undefined, exclude from object; language defaults to 'en')
    user: {
      ...(row.user_name !== null && { name: row.user_name }),
      ...(row.user_email !== null && { email: row.user_email }),
      ...(row.user_github_username !== null && { githubUsername: row.user_github_username }),
      preferredLanguage: (row.user_preferred_language ?? 'en') as Language,
    },

    // EnvironmentConfig
    environment: {
      defaultEditor: row.env_default_editor as EditorType,
      shellPreference: row.env_shell_preference,
      terminalPreference: (row.env_terminal_preference ?? 'system') as TerminalType,
    },

    system: {
      logLevel: row.sys_log_level,
    },

    // AgentConfig (NULL → undefined for optional token)
    agent: {
      // A removed agent type (aider, continue — spec 135) reads back as the default.
      type: getAgentDescriptor(row.agent_type)
        ? (row.agent_type as AgentType)
        : createDefaultSettings().agent.type,
      authMethod: row.agent_auth_method as AgentAuthMethod,
      ...(row.agent_token !== null && { token: row.agent_token }),
    },

    // NotificationPreferences (INTEGER 0/1 → boolean)
    notifications: {
      inApp: { enabled: row.notif_in_app_enabled === 1 },
      browser: { enabled: row.notif_browser_enabled === 1 },
      desktop: { enabled: row.notif_desktop_enabled === 1 },
      events: {
        agentStarted: row.notif_evt_agent_started === 1,
        phaseCompleted: row.notif_evt_phase_completed === 1,
        waitingApproval: row.notif_evt_waiting_approval === 1,
        agentCompleted: row.notif_evt_agent_completed === 1,
        agentFailed: row.notif_evt_agent_failed === 1,
        prMerged: row.notif_evt_pr_merged === 1,
        prClosed: row.notif_evt_pr_closed === 1,
        prChecksPassed: row.notif_evt_pr_checks_passed === 1,
        prChecksFailed: row.notif_evt_pr_checks_failed === 1,
        prBlocked: row.notif_evt_pr_blocked === 1,
        mergeReviewReady: row.notif_evt_merge_review_ready === 1,
        workflowStarted: row.notif_evt_workflow_started === 1,
        workflowCompleted: row.notif_evt_workflow_completed === 1,
        workflowFailed: row.notif_evt_workflow_failed === 1,
        fleetBreakerTripped: (row.notif_evt_fleet_breaker_tripped ?? 1) !== 0,
      },
    },

    // WorkflowConfig (INTEGER → boolean)
    workflow: {
      openPrOnImplementationComplete: row.workflow_open_pr_on_impl_complete === 1,
      approvalGateDefaults: {
        allowPrd: row.approval_gate_allow_prd === 1,
        allowPlan: row.approval_gate_allow_plan === 1,
        allowMerge: row.approval_gate_allow_merge === 1,
        pushOnImplementationComplete: row.approval_gate_push_on_impl_complete === 1,
      },
      ...(row.ci_max_fix_attempts !== null && { ciMaxFixAttempts: row.ci_max_fix_attempts }),
      ...(row.workflow_decision_default_timeout_minutes != null && {
        decisionDefaultTimeoutMinutes: row.workflow_decision_default_timeout_minutes,
      }),
      ...(row.ci_watch_timeout_ms !== null && { ciWatchTimeoutMs: row.ci_watch_timeout_ms }),
      ...(row.ci_log_max_chars !== null && { ciLogMaxChars: row.ci_log_max_chars }),
      ...buildStageTimeoutsFromRow(row),
      ...buildAnalyzeRepoTimeoutsFromRow(row),
      ...buildSkillInjectionFromRow(row),
      ...buildQueuePauseFromRow(row),
      ...buildBreakerTripFromRow(row),
      ...(row.workflow_breaker_acknowledged_at !== null && {
        breakerAcknowledgedAt: row.workflow_breaker_acknowledged_at,
      }),
      ...(row.workflow_circuit_breaker_auto_pause_queue != null && {
        circuitBreakerAutoPauseQueue: row.workflow_circuit_breaker_auto_pause_queue !== 0,
      }),
      ciWatchEnabled: row.ci_watch_enabled !== 0,
      // The user's ceiling, NOT the paused 0 — a paused fleet that displayed
      // "unlimited" would also leave resume with nothing to restore.
      maxParallelFeatures: resolveConfiguredMaxParallelFeatures({
        workflow: { maxParallelFeatures: row.workflow_max_parallel_features },
      }),
      enableEvidence: row.workflow_enable_evidence === 1,
      commitEvidence: row.workflow_commit_evidence === 1,
      hideCiStatus: row.hide_ci_status === 1,
      defaultMode: row.default_mode ?? 'Fast',
      ...(row.exploration_max_iterations !== null && {
        explorationMaxIterations: row.exploration_max_iterations,
      }),
      autoArchiveDelayMinutes: row.auto_archive_delay_minutes ?? 10,
    },

    // FeatureFlags (INTEGER 0/1 → boolean)
    featureFlags: {
      envDeploy: row.feature_flag_env_deploy === 1,
      debug: row.feature_flag_debug === 1,
      reactFileManager: row.feature_flag_react_file_manager === 1,
      projects: row.feature_flag_projects === 1,
      codeReview: row.feature_flag_code_review === 1,
      collaboration: row.feature_flag_collaboration === 1,
      bedrockIntegration: row.feature_flag_bedrock_integration === 1,
      whatsappDispatch: row.feature_flag_whatsapp_dispatch === 1,
      aspm: row.feature_flag_aspm === 1,
      clusters: row.feature_flag_clusters === 1,
      // Default true when column is missing/null (pre-migration upgrades)
      scheduledWorkflows: row.feature_flag_scheduled_workflows === 1,
      // Default true when column is missing/null (pre-migration upgrades)
      githubImport: (row.feature_flag_github_import ?? 1) !== 0,
      queryAwareHarness: row.feature_flag_query_aware_harness === 1,
      spaces: row.feature_flag_spaces === 1,
      trackers: row.feature_flag_trackers === 1,
      knowledge: row.feature_flag_knowledge === 1,
      signals: row.feature_flag_signals === 1,
      opportunities: row.feature_flag_opportunities === 1,
      feedback: row.feature_flag_feedback === 1,
      discovery: row.feature_flag_discovery === 1,
      incidents: row.feature_flag_incidents === 1,
      outcomes: row.feature_flag_outcomes === 1,
      docsFirst: row.feature_flag_docs_first === 1,
      autopilot: row.feature_flag_autopilot === 1,
      factory: row.feature_flag_factory === 1,
      sdlcBoard: row.feature_flag_sdlc_board === 1,
      agentCoordination: row.feature_flag_agent_coordination === 1,
      selfLearning: row.feature_flag_self_learning === 1,
      approvalAudit: row.feature_flag_approval_audit === 1,
      fleetController: row.feature_flag_fleet_controller === 1,
    },

    // InteractiveAgentConfig (INTEGER 0/1 → boolean, integer → number)
    interactiveAgent: {
      enabled: (row.interactive_agent_enabled ?? 1) !== 0,
      autoTimeoutMinutes: row.interactive_agent_auto_timeout_minutes ?? 15,
      maxConcurrentSessions: row.interactive_agent_max_concurrent_sessions ?? 3,
    },

    // FabLayoutConfig (INTEGER 0/1 → boolean)
    fabLayout: {
      swapPosition: (row.fab_position_swapped ?? 0) !== 0,
    },

    // Default home page
    defaultHomePage: (row.default_home_page ?? 'control-center') as DefaultHomePage,

    // WhatsApp integration config (spec 101)
    whatsapp: buildWhatsAppFromRow(row),

    // SecurityConfig (TEXT → string, nullable TEXT → optional string)
    security: {
      mode: (row.security_mode ?? 'Advisory') as SecurityMode,
      ...(row.security_last_evaluation_at !== null && {
        lastEvaluationAt: row.security_last_evaluation_at,
      }),
      ...(row.security_policy_source !== null && {
        policySource: row.security_policy_source,
      }),
    },

    // Messaging remote control (migration 056)
    // Always present — even for rows written before the migration, defaults
    // decode to { enabled: false, debounceMs: 5000, chatBufferMs: 3000 } so
    // consumers always see a valid MessagingConfig shape.
    messaging: messagingFromRow(row),

    // WorktreeConfig (migration 139) — omitted entirely when nothing is
    // configured, so `settings.worktree` stays undefined for the default
    // built-in `git worktree add` flow.
    ...(worktree !== undefined && { worktree }),

    // HarnessConfig (migration 151) — undefined when never configured
    ...(harness !== undefined && { harness }),

    // Telemetry preferences (migration 166) — always present, defaults on
    telemetry: telemetryFromRow(row),

    // LearningConfig (migration 174) — undefined when never configured
    ...(learning !== undefined && { learning }),

    // ApprovalAuditConfig (migration 179) — undefined when never configured
    ...(approvalAudit !== undefined && { approvalAudit }),

    // Onboarding (INTEGER → boolean)
    onboardingComplete: row.onboarding_complete === 1,
  };
}

/**
 * Deserialize MessagingConfig from the DB row. Returns a fully populated
 * MessagingConfig with safe defaults for rows that predate migration 056 or
 * were written by code that never set the messaging field (e.g. main branch).
 */
function messagingFromRow(row: SettingsRow): MessagingConfig {
  const telegram = readPlatform(
    row.messaging_telegram_enabled,
    row.messaging_telegram_paired,
    row.messaging_telegram_chat_id,
    row.messaging_telegram_route_id,
    row.messaging_telegram_route_token,
    row.messaging_telegram_public_url,
    row.messaging_telegram_bot_token,
    row.messaging_telegram_pending_code,
    row.messaging_telegram_pending_expires_at
  );
  const whatsapp = readPlatform(
    row.messaging_whatsapp_enabled,
    row.messaging_whatsapp_paired,
    row.messaging_whatsapp_chat_id,
    row.messaging_whatsapp_route_id,
    row.messaging_whatsapp_route_token,
    row.messaging_whatsapp_public_url,
    row.messaging_whatsapp_bot_token,
    row.messaging_whatsapp_pending_code,
    row.messaging_whatsapp_pending_expires_at
  );

  const config: MessagingConfig = {
    enabled: (row.messaging_enabled ?? 0) === 1,
    debounceMs: row.messaging_debounce_ms ?? 5000,
    chatBufferMs: row.messaging_chat_buffer_ms ?? 3000,
  };
  if (row.messaging_gateway_url !== null && row.messaging_gateway_url !== undefined) {
    config.gatewayUrl = row.messaging_gateway_url;
  }
  if (row.messaging_device_id !== null && row.messaging_device_id !== undefined) {
    config.deviceId = row.messaging_device_id;
  }
  if (row.messaging_gateway_client_id !== null && row.messaging_gateway_client_id !== undefined) {
    config.gatewayClientId = row.messaging_gateway_client_id;
  }
  if (telegram) config.telegram = telegram;
  if (whatsapp) config.whatsapp = whatsapp;
  return config;
}

function readPlatform(
  enabled: number | null | undefined,
  paired: number | null | undefined,
  chatId: string | null,
  routeId: string | null,
  routeToken: string | null,
  publicUrl: string | null,
  botToken: string | null,
  pendingCode: string | null,
  pendingExpiresAt: string | null
): MessagingPlatformConfig | undefined {
  // Omit the platform entirely when no data has been written. This matches
  // the pre-persistence shape where callers used `config.telegram?.paired`.
  const hasAny =
    (enabled ?? 0) === 1 ||
    (paired ?? 0) === 1 ||
    chatId !== null ||
    routeId !== null ||
    routeToken !== null ||
    publicUrl !== null ||
    botToken !== null ||
    pendingCode !== null ||
    pendingExpiresAt !== null;
  if (!hasAny) return undefined;

  const platform: MessagingPlatformConfig = {
    enabled: (enabled ?? 0) === 1,
    paired: (paired ?? 0) === 1,
  };
  if (chatId !== null) platform.chatId = chatId;
  if (routeId !== null) platform.routeId = routeId;
  if (routeToken !== null) platform.routeToken = routeToken;
  if (publicUrl !== null) platform.publicUrl = publicUrl;
  if (botToken !== null) platform.botToken = botToken;
  if (pendingCode !== null) platform.pendingPairingCode = pendingCode;
  if (pendingExpiresAt !== null) platform.pendingPairingExpiresAt = pendingExpiresAt;
  return platform;
}
