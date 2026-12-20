/**
 * Settings Defaults Factory
 *
 * Factory function for creating Settings entities with sensible defaults
 * matching the TypeSpec model specification.
 *
 * This factory ensures:
 * - Default model: DEFAULT_MODEL_ID (claude-opus-5-5)
 * - User profile fields are optional (empty object)
 * - Editor defaults to vscode, shell to bash
 * - Auto-update enabled, log level set to info
 * - Unique IDs and timestamps generated for each instance
 */

import type {
  Settings,
  ModelConfiguration,
  UserProfile,
  EnvironmentConfig,
  SystemConfig,
  AgentConfig,
  NotificationPreferences,
  WorkflowConfig,
  ApprovalGateDefaults,
  FeatureFlags,
  SkillInjectionConfig,
  WhatsAppConfig,
  SecurityConfig,
  TelemetryConfig,
} from '../generated/output';
import { DEFAULT_TELEMETRY_PREFERENCES } from '../shared/telemetry/telemetry-state';
import {
  AgentType,
  AgentAuthMethod,
  DefaultHomePage,
  EditorType,
  SkillSourceType,
  SecurityMode,
  TerminalType,
  WhatsAppAdapterKind,
} from '../generated/output';
import { UNLIMITED_PARALLEL_FEATURES } from '../shared/parallel-feature-limit';
import { DEFAULT_MODEL_ID } from '../shared/default-model';

/**
 * Default code editor preference.
 * Most widely used editor in the development community.
 */
const DEFAULT_EDITOR = EditorType.VsCode;

/**
 * Default shell preference.
 * Most common shell across Unix-like systems.
 */
const DEFAULT_SHELL = 'bash' as const;

/**
 * Default terminal emulator preference.
 * Uses the OS default terminal (Terminal.app on macOS, etc.).
 */
const DEFAULT_TERMINAL = TerminalType.System;

/**
 * Default log level for CLI output.
 * Provides informational messages without overwhelming verbosity.
 */
const DEFAULT_LOG_LEVEL = 'info' as const;

/**
 * Default AI coding agent.
 * Claude Code is the only currently supported agent.
 */
const DEFAULT_AGENT_TYPE = AgentType.ClaudeCode;

/**
 * Default agent authentication method.
 * Session auth uses the agent's built-in authentication.
 */
const DEFAULT_AUTH_METHOD = AgentAuthMethod.Session;

/**
 * Creates a Settings entity with sensible defaults.
 *
 * Default values match the TypeSpec model specification:
 * - Default AI model: claude-sonnet-4-6
 * - Editor: vscode
 * - Shell: bash
 * - Auto-update: enabled
 * - Log level: info
 * - User profile: empty (all fields optional)
 * - Agent: Claude Code with session auth
 *
 * @returns Settings entity with default values
 *
 * @example
 * ```typescript
 * const settings = createDefaultSettings();
 * console.log(settings.models.default); // "claude-sonnet-4-6"
 * console.log(settings.environment.defaultEditor); // "vscode"
 * ```
 */
export function createDefaultSettings(): Settings {
  const now = new Date();

  const models: ModelConfiguration = {
    default: DEFAULT_MODEL_ID,
  };

  const user: UserProfile = {};

  const environment: EnvironmentConfig = {
    defaultEditor: DEFAULT_EDITOR,
    shellPreference: DEFAULT_SHELL,
    terminalPreference: DEFAULT_TERMINAL,
    defaultCloneDirectory: '~/repos',
  };

  const system: SystemConfig = {
    logLevel: DEFAULT_LOG_LEVEL,
  };

  const agent: AgentConfig = {
    type: DEFAULT_AGENT_TYPE,
    authMethod: DEFAULT_AUTH_METHOD,
  };

  const notifications: NotificationPreferences = {
    inApp: { enabled: true },
    browser: { enabled: true },
    desktop: { enabled: false },
    events: {
      agentStarted: true,
      phaseCompleted: true,
      waitingApproval: true,
      agentCompleted: true,
      agentFailed: true,
      prMerged: true,
      prClosed: true,
      prChecksPassed: true,
      prChecksFailed: true,
      prBlocked: true,
      mergeReviewReady: true,
      workflowStarted: true,
      workflowCompleted: true,
      workflowFailed: true,
      fleetBreakerTripped: true,
    },
  };

  const approvalGateDefaults: ApprovalGateDefaults = {
    allowPrd: false,
    allowPlan: false,
    allowMerge: false,
    pushOnImplementationComplete: false,
  };

  const skillInjection: SkillInjectionConfig = {
    enabled: false,
    skills: [
      {
        name: 'architecture-reviewer',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'architecture-reviewer',
      },
      {
        name: 'cross-validate-artifacts',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'cross-validate-artifacts',
      },
      {
        name: 'mermaid-diagrams',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'mermaid-diagrams',
      },
      {
        name: 'react-flow',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'react-flow',
      },
      {
        name: 'shadcn-ui',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'shadcn-ui',
      },
      {
        name: 'shep-workstreams',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'shep-workstreams',
      },
      {
        name: 'tsp-model',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'tsp-model',
      },
      {
        name: 'vercel-react-best-practices',
        type: SkillSourceType.Remote,
        source: 'shep-ai/shep',
        remoteSkillName: 'vercel-react-best-practices',
      },
      {
        name: 'frontend-design',
        type: SkillSourceType.Remote,
        source: 'anthropics/claude-code',
        remoteSkillName: 'frontend-design',
      },
      {
        name: 'remotion-best-practices',
        type: SkillSourceType.Remote,
        source: 'remotion-dev/skills',
        remoteSkillName: 'remotion-best-practices',
      },
    ],
  };

  const workflow: WorkflowConfig = {
    openPrOnImplementationComplete: false,
    approvalGateDefaults,
    ciWatchEnabled: true,
    maxParallelFeatures: UNLIMITED_PARALLEL_FEATURES,
    enableEvidence: false,
    commitEvidence: false,
    defaultMode: 'Fast',
    explorationMaxIterations: 10,
    autoArchiveDelayMinutes: 10,
    skillInjection,
  };

  const featureFlags: FeatureFlags = {
    envDeploy: true,
    debug: false,
    reactFileManager: false,
    projects: true,
    codeReview: true,
    collaboration: true,
    aspm: false,
    bedrockIntegration: true,
    whatsappDispatch: false,
    clusters: false,
    scheduledWorkflows: false,
    githubImport: true,
    queryAwareHarness: false,
    // Software-factory areas (spec 135): on, so nothing changes for users.
    spaces: true,
    trackers: true,
    knowledge: true,
    signals: true,
    opportunities: true,
    feedback: true,
    discovery: true,
    incidents: true,
    outcomes: true,
    docsFirst: true,
    autopilot: true,
    factory: true,
    // The SDLC board is opt-in (spec 140).
    sdlcBoard: false,
    // Agent coordination of overlapping features is opt-in (spec 141).
    agentCoordination: false,
    selfLearning: false,
    approvalAudit: false,
    // The autonomous fleet controller is opt-in (spec 155).
    fleetController: false,
  };

  const whatsapp: WhatsAppConfig = {
    enabled: false,
    adapter: WhatsAppAdapterKind.Baileys,
  };

  const security: SecurityConfig = {
    mode: SecurityMode.Advisory,
  };

  const telemetry: TelemetryConfig = {
    ...DEFAULT_TELEMETRY_PREFERENCES,
    installId: globalThis.crypto.randomUUID(),
  };

  return {
    id: globalThis.crypto.randomUUID(),
    models,
    user,
    environment,
    system,
    agent,
    notifications,
    workflow,
    featureFlags,
    whatsapp,
    defaultHomePage: DefaultHomePage.ControlCenter,
    security,
    telemetry,
    onboardingComplete: false,
    createdAt: now,
    updatedAt: now,
  };
}
