/**
 * FeatureAgentSupervisorGateEvaluator — unit tests (spec 093, task 29).
 *
 * Verifies the three autonomy-routing branches end-to-end with the
 * stub supervisor executor:
 *  - advisory:    notification path proceeds; gate is NOT auto-closed.
 *  - co-sign:     same as advisory (gate stays open until both votes).
 *  - autonomous:  supervisor's approve/reject closes the gate via
 *                 ApproveAgentRunUseCase / RejectAgentRunUseCase with
 *                 actor = `supervisor:<id>`.
 *
 * Plus a "no policy" smoke test confirming the evaluator is a no-op
 * when no supervisor is configured for the scope, preserving the
 * pre-spec-093 behaviour (NFR-14).
 *
 * The supervisor decision use case under the hood is exercised with an
 * in-memory policy / decision repo and a stub executor so no LLM call
 * happens.
 */

import 'reflect-metadata';
import { describe, it, expect, beforeEach, vi } from 'vitest';

import { ApproveAgentRunUseCase } from '@/application/use-cases/agents/approve-agent-run.use-case.js';
import { ConfigureSupervisorUseCase } from '@/application/use-cases/agents/configure-supervisor.use-case.js';
import { EvaluateSupervisorDecisionUseCase } from '@/application/use-cases/agents/evaluate-supervisor-decision.use-case.js';
import { GetSupervisorPolicyUseCase } from '@/application/use-cases/agents/get-supervisor-policy.use-case.js';
import { RejectAgentRunUseCase } from '@/application/use-cases/agents/reject-agent-run.use-case.js';
import {
  FeatureAgentSupervisorGateEvaluator,
  resolveEffectiveAutonomy,
} from '@/infrastructure/services/agents/feature-agent/feature-agent-supervisor-gate-evaluator.js';
import { CollectGateMetricsUseCase } from '@/application/use-cases/fleet/collect-gate-metrics.use-case.js';
import { EvaluateGateGuardrailsUseCase } from '@/application/use-cases/fleet/evaluate-gate-guardrails.use-case.js';
import { parseGuardrailRules } from '@/domain/shared/guardrail-rules.js';
import { InMemorySupervisorAgent } from '@/infrastructure/adapters/in-memory/in-memory-supervisor-agent.js';
import { InMemorySupervisorDecisionRepository } from '@/infrastructure/adapters/in-memory/in-memory-supervisor-decision-repository.js';
import { InMemorySupervisorPolicyRepository } from '@/infrastructure/adapters/in-memory/in-memory-supervisor-policy-repository.js';
import {
  AgentRunStatus,
  CiStatus,
  AutomaticApprovalMechanism,
  GuardrailGateType,
  SupervisorAutonomy,
  SupervisorScopeType,
  SupervisorVerdict,
  type GuardrailRule,
  type ActivityEntry,
  type AgentRun,
  type Application,
  type Settings,
  type SupervisorPolicy,
} from '@/domain/generated/output.js';
import type { IActivityLogRepository } from '@/application/ports/output/repositories/activity-log-repository.interface.js';
import type { IApplicationRepository } from '@/application/ports/output/repositories/application-repository.interface.js';
import type { ISettingsRepository } from '@/application/ports/output/repositories/settings.repository.interface.js';
import { createMockAgentRunRepository } from '../../../../../helpers/agent-run-repository.fake.js';
import { createMockSettingsRepository } from '../../../../../helpers/settings-repository.mock.js';

// Reject use case mocks fs / yaml — we stub them so the evaluator can
// drive the autonomous-reject path without touching disk.
vi.mock('node:fs', () => ({
  readFileSync: vi.fn().mockReturnValue('{}'),
}));
vi.mock('js-yaml', () => ({
  default: {
    load: vi.fn().mockReturnValue({}),
    dump: vi.fn().mockReturnValue('yaml'),
  },
}));

class InMemoryActivityLog implements IActivityLogRepository {
  readonly entries: ActivityEntry[] = [];
  async create(entry: ActivityEntry): Promise<void> {
    this.entries.push({ ...entry });
  }
  async listByWorkItem(workItemId: string): Promise<ActivityEntry[]> {
    return this.entries.filter((e) => e.workItemId === workItemId).map((e) => ({ ...e }));
  }
}

function settingsRepo(collaboration: boolean): ISettingsRepository {
  return {
    ...createMockSettingsRepository(),
    initialize: vi.fn().mockResolvedValue(undefined),
    load: vi.fn().mockResolvedValue({ featureFlags: { collaboration } } as unknown as Settings),
    update: vi.fn().mockResolvedValue(undefined),
  };
}

function applicationRepo(app: Application | null): IApplicationRepository {
  return {
    create: vi.fn(),
    findById: vi.fn().mockResolvedValue(app),
    findBySlug: vi.fn().mockResolvedValue(null),
    findByPath: vi.fn().mockResolvedValue(app),
    list: vi.fn().mockResolvedValue(app ? [app] : []),
    update: vi.fn(),
    softDelete: vi.fn(),
    restore: vi.fn(),
  } as unknown as IApplicationRepository;
}

function makeApp(): Application {
  return {
    id: 'app-1',
    name: 'My App',
    slug: 'my-app',
  } as unknown as Application;
}

function waitingRun(): AgentRun {
  return {
    id: 'run-1',
    agentType: 'claude-code' as any,
    agentName: 'feature-agent',
    status: AgentRunStatus.waitingApproval,
    prompt: '...',
    threadId: 'thread-1',
    featureId: 'feat-1',
    repositoryPath: '/repo',
    approvalGates: { allowPrd: false, allowPlan: false, allowMerge: false },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeApprove(activityLog: IActivityLogRepository, runRepo: any, processService: any) {
  return new ApproveAgentRunUseCase(
    runRepo,
    processService,
    {
      create: vi.fn(),
      findById: vi.fn().mockResolvedValue({
        id: 'feat-1',
        branch: 'feat/x',
        repositoryPath: '/repo',
        specPath: '/repo/.shep/wt/feat-x',
        worktreePath: '/repo/.shep/wt/feat-x',
      }),
      findBySlug: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    } as any,
    {
      save: vi.fn(),
      update: vi.fn(),
      updateApprovalWait: vi.fn(),
      findByRunId: vi.fn().mockResolvedValue([]),
      findByFeatureId: vi.fn(),
    } as any,
    { getWorktreePath: vi.fn().mockReturnValue('/wt') },
    { writeSpecFileAtomic: vi.fn(), safeYamlDump: vi.fn().mockReturnValue('yaml') },
    activityLog,
    { load: vi.fn().mockResolvedValue(null) } as any
  );
}

function makeReject(activityLog: IActivityLogRepository, runRepo: any, processService: any) {
  return new RejectAgentRunUseCase(
    runRepo,
    processService,
    {
      create: vi.fn(),
      findById: vi.fn().mockResolvedValue({
        id: 'feat-1',
        branch: 'feat/x',
        repositoryPath: '/repo',
        specPath: '/repo/.shep/wt/feat-x',
        worktreePath: '/repo/.shep/wt/feat-x',
        push: false,
        openPr: false,
      }),
      findBySlug: vi.fn(),
      list: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    } as any,
    {
      save: vi.fn(),
      update: vi.fn(),
      updateApprovalWait: vi.fn(),
      findByRunId: vi.fn().mockResolvedValue([]),
      findByFeatureId: vi.fn(),
    } as any,
    { getWorktreePath: vi.fn().mockReturnValue('/wt') },
    { writeSpecFileAtomic: vi.fn(), safeYamlDump: vi.fn().mockReturnValue('yaml') },
    { recordLifecycleEvent: vi.fn().mockResolvedValue(undefined) },
    activityLog,
    { load: vi.fn().mockResolvedValue(null) } as any
  );
}

interface EvaluatorBundle {
  evaluator: FeatureAgentSupervisorGateEvaluator;
  activityLog: InMemoryActivityLog;
  policyRepo: InMemorySupervisorPolicyRepository;
  decisionRepo: InMemorySupervisorDecisionRepository;
  approveSpy: ReturnType<typeof vi.spyOn>;
  rejectSpy: ReturnType<typeof vi.spyOn>;
  runRepo: any;
  /** The LLM evaluator, exposed so tests can assert it was skipped. */
  evaluateDecision: EvaluateSupervisorDecisionUseCase;
  /** Records approvals made without a person (spec 154). */
  recordApproval: { execute: ReturnType<typeof vi.fn> };
  /** Mock feature repository backing the guardrail metric lookup. */
  featureRepo: { findById: ReturnType<typeof vi.fn> };
  /** Mock git service backing the guardrail metric lookup. */
  gitPrService: {
    getDefaultBranch: ReturnType<typeof vi.fn>;
    getPrDiffSummary: ReturnType<typeof vi.fn>;
    getFileDiffs: ReturnType<typeof vi.fn>;
  };
}

/** Gate metrics the guardrail pass reads, defaulted to "well within bounds". */
function defaultMetrics() {
  return {
    feature: { id: 'feature-1', worktreePath: '/tmp/wt', pr: { ciStatus: CiStatus.Success } },
    summary: { filesChanged: 2, additions: 30, deletions: 10, commitCount: 1 },
    fileDiffs: [{ path: 'src/app.ts' }],
  };
}

function buildEvaluator(opts: {
  collaboration: boolean;
  verdict: SupervisorVerdict;
  guardrailRules?: GuardrailRule[];
  metricsFailing?: boolean;
}): EvaluatorBundle {
  const policyRepo = new InMemorySupervisorPolicyRepository();
  const decisionRepo = new InMemorySupervisorDecisionRepository();
  const activityLog = new InMemoryActivityLog();
  const supervisorAgent = new InMemorySupervisorAgent({
    verdicts: {
      gate: { verdict: opts.verdict, rationale: 'stub' },
      question: { verdict: opts.verdict, rationale: 'stub' },
      message: { verdict: opts.verdict, rationale: 'stub' },
    },
  });
  const getPolicy = new GetSupervisorPolicyUseCase(policyRepo);
  const evaluateDecision = new EvaluateSupervisorDecisionUseCase(
    supervisorAgent,
    decisionRepo,
    activityLog,
    settingsRepo(opts.collaboration),
    getPolicy,
    { execute: vi.fn().mockResolvedValue({ escalated: false }) } as any
  );

  const runRepo = createMockAgentRunRepository({
    findById: vi.fn().mockResolvedValue(waitingRun()),
  });
  const processService = {
    spawn: vi.fn().mockReturnValue(123),
    isAlive: vi.fn().mockReturnValue(true),
    checkAndMarkCrashed: vi.fn(),
  };
  const approve = makeApprove(activityLog, runRepo, processService);
  const reject = makeReject(activityLog, runRepo, processService);
  const approveSpy = vi.spyOn(approve, 'execute');
  const rejectSpy = vi.spyOn(reject, 'execute');

  const metrics = defaultMetrics();
  const featureRepo = {
    findById: vi.fn().mockResolvedValue(opts.metricsFailing ? null : metrics.feature),
  };
  const gitPrService = {
    getDefaultBranch: vi.fn().mockResolvedValue('main'),
    getPrDiffSummary: vi.fn().mockImplementation(() => {
      if (opts.metricsFailing) return Promise.reject(new Error('git unavailable'));
      return Promise.resolve(metrics.summary);
    }),
    getFileDiffs: vi.fn().mockImplementation(() => {
      if (opts.metricsFailing) return Promise.reject(new Error('git unavailable'));
      return Promise.resolve(metrics.fileDiffs);
    }),
  };

  const recordApproval = { execute: vi.fn().mockResolvedValue(undefined) };
  const evaluator = new FeatureAgentSupervisorGateEvaluator(
    applicationRepo(makeApp()),
    getPolicy,
    evaluateDecision,
    approve,
    reject,
    new EvaluateGateGuardrailsUseCase(),
    new CollectGateMetricsUseCase(featureRepo as never, gitPrService as never),
    settingsRepo(opts.collaboration),
    recordApproval as never
  );

  return {
    evaluator,
    recordApproval,
    activityLog,
    policyRepo,
    decisionRepo,
    approveSpy,
    rejectSpy,
    runRepo,
    evaluateDecision,
    featureRepo,
    gitPrService,
  };
}

async function configurePolicy(
  policyRepo: InMemorySupervisorPolicyRepository,
  autonomy: SupervisorAutonomy,
  guardrailRules?: GuardrailRule[]
): Promise<void> {
  const configure = new ConfigureSupervisorUseCase(policyRepo);
  await configure.execute({
    scopeType: SupervisorScopeType.app,
    scopeId: 'app-1',
    autonomyLevel: autonomy,
    ...(guardrailRules ? { guardrailRules } : {}),
  });
}

describe('FeatureAgentSupervisorGateEvaluator', () => {
  let bundle: EvaluatorBundle;

  describe('autonomous mode', () => {
    beforeEach(async () => {
      bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
      await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous);
    });

    it('auto-resolves the gate via ApproveAgentRunUseCase when verdict is approve', async () => {
      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
        interruptNode: 'plan',
      });

      expect(result.evaluated).toBe(true);
      expect(result.autoResolved).toBe(true);
      expect(result.effectiveAutonomy).toBe(SupervisorAutonomy.autonomous);
      expect(result.verdict).toBe(SupervisorVerdict.approve);

      expect(bundle.approveSpy).toHaveBeenCalledWith(
        'run-1',
        undefined,
        expect.objectContaining({ namespace: 'supervisor' })
      );
      // The activity log carries the supervisor:<id> actor namespace.
      const supEntries = bundle.activityLog.entries.filter((e) =>
        e.actorId?.startsWith('supervisor:')
      );
      expect(supEntries.length).toBeGreaterThanOrEqual(1);
    });

    it('records the autonomous approval for audit, with its decision and actor (spec 154)', async () => {
      await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
        interruptNode: 'plan',
      });
      expect(bundle.recordApproval.execute).toHaveBeenCalledTimes(1);
      expect(bundle.recordApproval.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          featureId: 'feat-1',
          agentRunId: 'run-1',
          gate: GuardrailGateType.plan,
          mechanism: AutomaticApprovalMechanism.SupervisorAutonomous,
          scopeType: SupervisorScopeType.app,
          scopeId: 'app-1',
          supervisorDecisionId: expect.any(String),
          actorId: expect.stringMatching(/^supervisor:/),
        })
      );
    });

    it('auto-rejects the gate via RejectAgentRunUseCase when verdict is reject', async () => {
      bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.reject });
      await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous);

      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
      });

      expect(result.evaluated).toBe(true);
      expect(result.autoResolved).toBe(true);
      expect(result.verdict).toBe(SupervisorVerdict.reject);
      expect(bundle.rejectSpy).toHaveBeenCalled();
      expect(bundle.recordApproval.execute).not.toHaveBeenCalled();
    });
  });

  describe('advisory mode', () => {
    it('records a decision but does NOT auto-resolve the gate', async () => {
      bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.advise });
      await configurePolicy(bundle.policyRepo, SupervisorAutonomy.advisory);

      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
      });

      expect(result.evaluated).toBe(true);
      expect(result.autoResolved).toBe(false);
      expect(result.effectiveAutonomy).toBe(SupervisorAutonomy.advisory);
      expect(bundle.approveSpy).not.toHaveBeenCalled();
      expect(bundle.rejectSpy).not.toHaveBeenCalled();
      // The decision was still persisted via EvaluateSupervisorDecisionUseCase.
      const decisions = await bundle.decisionRepo.listByScope('app', 'app-1', undefined);
      expect(decisions).toHaveLength(1);
    });
  });

  describe('co-sign mode', () => {
    it('records a decision but does NOT auto-resolve the gate', async () => {
      bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
      await configurePolicy(bundle.policyRepo, SupervisorAutonomy.cosign);

      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
      });

      expect(result.evaluated).toBe(true);
      expect(result.autoResolved).toBe(false);
      expect(result.effectiveAutonomy).toBe(SupervisorAutonomy.cosign);
      expect(bundle.approveSpy).not.toHaveBeenCalled();
      expect(bundle.rejectSpy).not.toHaveBeenCalled();
    });
  });

  describe('no policy configured', () => {
    it('returns evaluated=false and never touches the gate', async () => {
      bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
      // No configurePolicy() call — scope has no SupervisorPolicy.

      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
      });

      expect(result.evaluated).toBe(false);
      expect(result.autoResolved).toBe(false);
      expect(bundle.approveSpy).not.toHaveBeenCalled();
      expect(bundle.rejectSpy).not.toHaveBeenCalled();
    });
  });

  describe('flag off', () => {
    it('is a no-op when collaboration flag is off (NFR-14)', async () => {
      bundle = buildEvaluator({ collaboration: false, verdict: SupervisorVerdict.approve });
      await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous);

      const result = await bundle.evaluator.evaluateForGate({
        runId: 'run-1',
        featureId: 'feat-1',
        repositoryPath: '/repo',
      });

      // The use case short-circuits inside EvaluateSupervisorDecisionUseCase
      // (skippedReason='flag-off'), so the evaluator surfaces evaluated=false.
      expect(result.evaluated).toBe(false);
      expect(result.autoResolved).toBe(false);
    });
  });
});

describe('resolveEffectiveAutonomy', () => {
  function policy(overrides: Partial<SupervisorPolicy> = {}): SupervisorPolicy {
    return {
      id: 'p-1',
      scopeType: SupervisorScopeType.app,
      scopeId: 'app-1',
      featureId: undefined,
      enabled: true,
      autonomyLevel: SupervisorAutonomy.advisory,
      gateAuthorityJson: undefined,
      modelId: undefined,
      promptVersion: undefined,
      policyRulesJson: undefined,
      notificationOverridesJson: undefined,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    } as SupervisorPolicy;
  }

  it('falls back to the default autonomy when no override map is set', () => {
    expect(resolveEffectiveAutonomy(policy(), 'plan')).toBe(SupervisorAutonomy.advisory);
  });

  it('uses the per-gate override when present', () => {
    const p = policy({
      autonomyLevel: SupervisorAutonomy.advisory,
      gateAuthorityJson: JSON.stringify({ merge: SupervisorAutonomy.autonomous }),
    });
    expect(resolveEffectiveAutonomy(p, 'merge')).toBe(SupervisorAutonomy.autonomous);
    expect(resolveEffectiveAutonomy(p, 'plan')).toBe(SupervisorAutonomy.advisory);
  });

  it('ignores malformed JSON and returns the default', () => {
    const p = policy({ gateAuthorityJson: '{not json' });
    expect(resolveEffectiveAutonomy(p, 'merge')).toBe(SupervisorAutonomy.advisory);
  });

  it('ignores invalid override values and returns the default', () => {
    const p = policy({ gateAuthorityJson: JSON.stringify({ plan: 'wat' }) });
    expect(resolveEffectiveAutonomy(p, 'plan')).toBe(SupervisorAutonomy.advisory);
  });
});

describe('deterministic guardrails (spec 111)', () => {
  let bundle: EvaluatorBundle;

  const gate = {
    runId: 'run-1',
    featureId: 'feat-1',
    repositoryPath: '/repo',
    interruptNode: 'plan',
  };

  const lowRiskRule: GuardrailRule = {
    id: 'rule-low-risk',
    gate: GuardrailGateType.plan,
    maxDiffLines: 250,
    maxFilesChanged: 5,
    blockedPathPatterns: ['**/auth/**'],
    autoApprove: true,
  };

  it('auto-approves through the supervisor actor without consulting the LLM', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.escalate });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.advisory, [lowRiskRule]);
    const decisionSpy = vi.spyOn(bundle.evaluateDecision, 'execute');

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBe('auto_approved');
    expect(result.autoResolved).toBe(true);
    expect(result.guardrailRuleId).toBe('rule-low-risk');
    expect(bundle.approveSpy).toHaveBeenCalledWith(
      'run-1',
      undefined,
      expect.objectContaining({ namespace: 'supervisor' })
    );
    expect(decisionSpy).not.toHaveBeenCalled();
    expect(bundle.recordApproval.execute).toHaveBeenCalledTimes(1);
    expect(bundle.recordApproval.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        gate: GuardrailGateType.plan,
        mechanism: AutomaticApprovalMechanism.GuardrailAutoApprove,
        guardrailRuleId: 'rule-low-risk',
        actorId: expect.stringMatching(/^supervisor:/),
      })
    );
  });

  it('records nothing when the guardrail escalates (spec 154)', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.advisory, [
      { ...lowRiskRule, maxDiffLines: 10 },
    ]);
    const result = await bundle.evaluator.evaluateForGate(gate);
    expect(result.guardrailVerdict).toBe('escalated');
    expect(bundle.recordApproval.execute).not.toHaveBeenCalled();
  });

  it('escalates and skips the LLM when the diff exceeds the bound', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous, [
      { ...lowRiskRule, maxDiffLines: 10 },
    ]);
    const decisionSpy = vi.spyOn(bundle.evaluateDecision, 'execute');

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBe('escalated');
    expect(result.autoResolved).toBe(false);
    expect(bundle.approveSpy).not.toHaveBeenCalled();
    // A deterministic breach must never be overridable by a model verdict.
    expect(decisionSpy).not.toHaveBeenCalled();
  });

  it('escalates when a blocked path is touched even though the size bounds pass', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous, [lowRiskRule]);
    bundle.gitPrService.getFileDiffs.mockResolvedValue([{ path: 'src/auth/session.ts' }]);

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBe('escalated');
    expect(bundle.approveSpy).not.toHaveBeenCalled();
  });

  it('fails closed when the diff metrics cannot be gathered', async () => {
    bundle = buildEvaluator({
      collaboration: true,
      verdict: SupervisorVerdict.approve,
      metricsFailing: true,
    });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous, [lowRiskRule]);

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBe('escalated');
    expect(bundle.approveSpy).not.toHaveBeenCalled();
  });

  it('fails closed when the stored rules are unreadable', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous);
    const policy = await bundle.policyRepo.findByScope(SupervisorScopeType.app, 'app-1');
    await bundle.policyRepo.update({ ...policy!, guardrailRulesJson: '{not json' });

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBe('escalated');
    expect(bundle.approveSpy).not.toHaveBeenCalled();
  });

  it('falls through to the LLM when every rule passed but none permits auto-approval', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.escalate });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.advisory, [
      { ...lowRiskRule, autoApprove: false },
    ]);
    const decisionSpy = vi.spyOn(bundle.evaluateDecision, 'execute');

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBeUndefined();
    expect(decisionSpy).toHaveBeenCalled();
    expect(bundle.approveSpy).not.toHaveBeenCalled();
  });

  it('stands down when the policy is disabled', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous, [lowRiskRule]);
    const policy = await bundle.policyRepo.findByScope(SupervisorScopeType.app, 'app-1');
    await bundle.policyRepo.update({ ...policy!, enabled: false });

    const result = await bundle.evaluator.evaluateForGate(gate);

    // Guardrails never auto-approve a disabled policy. This check is required
    // independently of the LLM path: `applyGuardrails` runs first, so it is the
    // only thing standing between a disabled policy and a deterministic
    // auto-approval.
    expect(result.guardrailVerdict).toBeUndefined();
  });

  it('does nothing when the collaboration feature flag is off', async () => {
    bundle = buildEvaluator({ collaboration: false, verdict: SupervisorVerdict.approve });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.autonomous, [lowRiskRule]);

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBeUndefined();
    expect(bundle.approveSpy).not.toHaveBeenCalled();
  });

  it('ignores rules configured for a different gate', async () => {
    bundle = buildEvaluator({ collaboration: true, verdict: SupervisorVerdict.escalate });
    await configurePolicy(bundle.policyRepo, SupervisorAutonomy.advisory, [
      { ...lowRiskRule, gate: GuardrailGateType.merge },
    ]);
    const decisionSpy = vi.spyOn(bundle.evaluateDecision, 'execute');

    const result = await bundle.evaluator.evaluateForGate(gate);

    expect(result.guardrailVerdict).toBeUndefined();
    expect(decisionSpy).toHaveBeenCalled();
  });
});

describe('parseGuardrailRules', () => {
  const valid: GuardrailRule = {
    id: 'r1',
    gate: GuardrailGateType.merge,
    autoApprove: true,
  };

  it('treats an absent value as "no rules configured"', () => {
    expect(parseGuardrailRules(undefined)).toEqual([]);
    expect(parseGuardrailRules('')).toEqual([]);
  });

  it('parses a well-formed rule array', () => {
    expect(parseGuardrailRules(JSON.stringify([valid]))).toEqual([valid]);
  });

  it('returns null for malformed JSON, a non-array, or a single bad rule', () => {
    expect(parseGuardrailRules('{not json')).toBeNull();
    expect(parseGuardrailRules(JSON.stringify({ id: 'r1' }))).toBeNull();
    // Silently dropping the broken entry would disable a safety bound unnoticed.
    expect(parseGuardrailRules(JSON.stringify([valid, { id: '' }]))).toBeNull();
    expect(parseGuardrailRules(JSON.stringify([{ ...valid, gate: 'nope' }]))).toBeNull();
  });
});
