import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { RecordAutomaticApprovalUseCase } from '@/application/use-cases/approval-audit/record-automatic-approval.use-case.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeGitCheckpointRepository } from '../../../../helpers/git-checkpoint.fakes.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  AutomaticApprovalMechanism as M,
  GitCheckpointKind,
  GuardrailGateType as G,
  GuardrailTighteningPolicy,
  SupervisorScopeType,
  type GitCheckpoint,
  type Settings,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-01T10:00:00Z');

function settings(on: boolean, sampleRate = 0.2): Settings {
  const s = createDefaultSettings();
  return {
    ...s,
    featureFlags: { ...s.featureFlags!, approvalAudit: on },
    approvalAudit: {
      sampleRate,
      maxAuditsPerDay: 20,
      holdMergeOnDisagreement: true,
      tighteningPolicy: GuardrailTighteningPolicy.Propose,
    },
  };
}

function checkpoint(sequence: number, commitSha: string): GitCheckpoint {
  return {
    id: `cp-${sequence}`,
    featureId: 'feat-1',
    sequence,
    kind: GitCheckpointKind.Step,
    node: 'implement',
    ref: `refs/shep/checkpoints/feat-1/${sequence}`,
    commitSha,
    treeSha: 'tree',
    filesChanged: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as GitCheckpoint;
}

describe('RecordAutomaticApprovalUseCase', () => {
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let checkpoints: ReturnType<typeof createFakeGitCheckpointRepository>;
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let logger: {
    debug: ReturnType<typeof vi.fn>;
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
  let useCase: RecordAutomaticApprovalUseCase;

  const input = {
    featureId: 'feat-1',
    agentRunId: 'run-1',
    gate: G.plan,
    mechanism: M.GuardrailAutoApprove,
    scopeType: SupervisorScopeType.repo,
    scopeId: 'repo-1',
    guardrailRuleId: 'rule-1',
    approvedAt: NOW,
  };

  beforeEach(() => {
    settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue(settings(true)),
    });
    checkpoints = createFakeGitCheckpointRepository([checkpoint(1, 'aaa'), checkpoint(2, 'bbb')]);
    audits = createFakeApprovalAuditRepository();
    logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    useCase = new RecordAutomaticApprovalUseCase(
      settingsRepo as never,
      checkpoints as never,
      audits as never,
      logger as never
    );
  });

  it('does nothing and calls no port when the flag is off', async () => {
    settingsRepo.load.mockResolvedValue(settings(false));
    expect(await useCase.execute(input)).toBeUndefined();
    expect(audits.create).not.toHaveBeenCalled();
    expect(checkpoints.listByFeatureId).not.toHaveBeenCalled();
  });

  it('records an always-audit approval as Pending with the latest checkpoint', async () => {
    const audit = await useCase.execute({ ...input, gate: G.merge });
    expect(audit).toMatchObject({
      featureId: 'feat-1',
      agentRunId: 'run-1',
      gate: G.merge,
      mechanism: M.GuardrailAutoApprove,
      scopeType: SupervisorScopeType.repo,
      scopeId: 'repo-1',
      guardrailRuleId: 'rule-1',
      checkpointCommit: 'bbb',
      sampled: true,
      alwaysAudit: true,
      status: ApprovalAuditStatus.Pending,
      holdsMerge: false,
      resolution: ApprovalAuditResolution.Open,
      approvedAt: NOW,
    });
    expect(audits.rows).toHaveLength(1);
  });

  it('records a sampled-out approval as NotSampled, and a rate-1 one as Pending', async () => {
    settingsRepo.load.mockResolvedValue(settings(true, 0));
    expect((await useCase.execute(input))?.status).toBe(ApprovalAuditStatus.NotSampled);
    settingsRepo.load.mockResolvedValue(settings(true, 1));
    expect((await useCase.execute(input))?.status).toBe(ApprovalAuditStatus.Pending);
  });

  it('omits the checkpoint when the feature has none', async () => {
    const audit = await useCase.execute({ ...input, featureId: 'feat-without' });
    expect(audit).toBeDefined();
    expect(audit?.checkpointCommit).toBeUndefined();
  });

  it('defaults the scope to global', async () => {
    const audit = await useCase.execute({
      featureId: 'feat-1',
      agentRunId: 'run-1',
      gate: G.prd,
      mechanism: M.PreAuthorizedGate,
    });
    expect(audit?.scopeType).toBe(SupervisorScopeType.global);
  });

  it('never throws to the caller when a port fails', async () => {
    audits.create.mockRejectedValue(new Error('disk full'));
    await expect(useCase.execute(input)).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
    settingsRepo.load.mockRejectedValue(new Error('locked'));
    await expect(useCase.execute(input)).resolves.toBeUndefined();
  });
});
