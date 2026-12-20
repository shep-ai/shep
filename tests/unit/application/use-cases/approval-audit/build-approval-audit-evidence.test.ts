import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BuildApprovalAuditEvidenceUseCase } from '@/application/use-cases/approval-audit/build-approval-audit-evidence.use-case.js';
import {
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  AutomaticApprovalMechanism as M,
  CiStatus,
  GitCheckpointKind,
  GuardrailGateType as G,
  SupervisorScopeType,
  type ApprovalAudit,
  type GitCheckpoint,
} from '@/domain/generated/output.js';
import type { FileDiff } from '@/application/ports/output/services/git-pr-service.interface.js';

const NOW = new Date('2026-12-01T10:00:00Z');

const AUDIT: ApprovalAudit = {
  id: 'audit-1',
  featureId: 'feat-1',
  agentRunId: 'run-1',
  gate: G.merge,
  mechanism: M.GuardrailAutoApprove,
  scopeType: SupervisorScopeType.repo,
  scopeId: '/repo',
  guardrailRuleId: 'rule-1',
  checkpointCommit: 'c2',
  approvedAt: NOW,
  sampled: true,
  alwaysAudit: true,
  status: ApprovalAuditStatus.Running,
  holdsMerge: false,
  resolution: ApprovalAuditResolution.Open,
  createdAt: NOW,
  updatedAt: NOW,
};

function cp(sequence: number, commitSha: string, kind = GitCheckpointKind.Step): GitCheckpoint {
  return {
    id: `cp-${sequence}`,
    featureId: 'feat-1',
    sequence,
    kind,
    node: sequence === 0 ? 'baseline' : 'implement',
    ref: `r${sequence}`,
    commitSha,
    treeSha: 't',
    filesChanged: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as GitCheckpoint;
}

const DIFF: FileDiff[] = [
  {
    path: 'src/a.ts',
    additions: 1,
    deletions: 1,
    status: 'modified',
    hunks: [
      {
        header: '@@ -1 +1 @@',
        lines: [
          { type: 'removed', content: 'old' },
          { type: 'added', content: 'new' },
        ],
      },
    ],
  },
];

describe('BuildApprovalAuditEvidenceUseCase', () => {
  let features: { findById: ReturnType<typeof vi.fn> };
  let checkpoints: { listByFeatureId: ReturnType<typeof vi.fn> };
  let checkpointDiff: { execute: ReturnType<typeof vi.fn> };
  let gitPr: { getDefaultBranch: ReturnType<typeof vi.fn>; getFileDiffs: ReturnType<typeof vi.fn> };
  let policies: { findByScope: ReturnType<typeof vi.fn> };
  let decisions: { findById: ReturnType<typeof vi.fn> };
  let specs: { read: ReturnType<typeof vi.fn> };
  let useCase: BuildApprovalAuditEvidenceUseCase;

  beforeEach(() => {
    features = {
      findById: vi.fn().mockResolvedValue({
        id: 'feat-1',
        name: 'Add login',
        description: 'Users can log in',
        userQuery: 'add a login page',
        repositoryPath: '/repo',
        worktreePath: '/wt',
        specPath: '/repo/specs/1',
        pr: { ciStatus: CiStatus.Success },
      }),
    };
    checkpoints = {
      listByFeatureId: vi
        .fn()
        .mockResolvedValue([cp(0, 'c0', GitCheckpointKind.Baseline), cp(1, 'c1'), cp(2, 'c2')]),
    };
    checkpointDiff = { execute: vi.fn().mockResolvedValue({ files: DIFF }) };
    gitPr = {
      getDefaultBranch: vi.fn().mockResolvedValue('main'),
      getFileDiffs: vi.fn().mockResolvedValue(DIFF),
    };
    policies = {
      findByScope: vi.fn().mockResolvedValue({
        guardrailRulesJson: JSON.stringify([
          { id: 'rule-1', gate: 'merge', maxDiffLines: 400, autoApprove: true },
        ]),
      }),
    };
    decisions = {
      findById: vi.fn().mockResolvedValue({ rationale: 'looks fine', confidence: 0.8 }),
    };
    specs = { read: vi.fn().mockResolvedValue('name: login') };
    useCase = new BuildApprovalAuditEvidenceUseCase(
      features as never,
      checkpoints as never,
      checkpointDiff as never,
      gitPr as never,
      policies as never,
      decisions as never,
      specs as never
    );
  });

  it('diffs the baseline checkpoint against the one recorded at approval', async () => {
    const evidence = await useCase.execute(AUDIT);
    expect(checkpointDiff.execute).toHaveBeenCalledWith({
      featureId: 'feat-1',
      from: '0',
      to: '2',
    });
    expect(evidence).toMatchObject({
      evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
      request: expect.stringContaining('add a login page'),
      spec: 'name: login',
      metrics: { diffLines: 2, filesChanged: 1, modifiedFiles: ['src/a.ts'], ciPassed: true },
      approval: {
        mechanism: M.GuardrailAutoApprove,
        gate: G.merge,
        rule: { id: 'rule-1', maxDiffLines: 400 },
      },
    });
    expect(evidence?.rules.map((r) => r.id)).toEqual(['rule-1']);
    expect(evidence?.diff[0].patch).toContain('+new');
    expect(gitPr.getFileDiffs).not.toHaveBeenCalled();
  });

  it('falls back to the live worktree when no checkpoint matches', async () => {
    const evidence = await useCase.execute({ ...AUDIT, checkpointCommit: undefined });
    expect(evidence?.evidenceSource).toBe(ApprovalAuditEvidenceSource.LiveWorktree);
    expect(gitPr.getFileDiffs).toHaveBeenCalledWith('/wt', 'main');
  });

  it('has no evidence without a checkpoint or a worktree', async () => {
    features.findById.mockResolvedValue({ id: 'feat-1', name: 'x', repositoryPath: '/repo' });
    checkpoints.listByFeatureId.mockResolvedValue([]);
    expect(await useCase.execute({ ...AUDIT, checkpointCommit: undefined })).toBeUndefined();
    features.findById.mockResolvedValue(null);
    expect(await useCase.execute(AUDIT)).toBeUndefined();
  });

  it('carries the supervisor rationale for an autonomous approval', async () => {
    const evidence = await useCase.execute({
      ...AUDIT,
      mechanism: M.SupervisorAutonomous,
      guardrailRuleId: undefined,
      supervisorDecisionId: 'dec-1',
    });
    expect(decisions.findById).toHaveBeenCalledWith('dec-1');
    expect(evidence?.approval).toMatchObject({ rationale: 'looks fine', confidence: 0.8 });
    expect(evidence?.approval.rule).toBeUndefined();
  });

  it('has no transcript, session or run log field', async () => {
    const evidence = await useCase.execute(AUDIT);
    const keys = Object.keys(evidence ?? {});
    for (const forbidden of ['transcript', 'session', 'sessionId', 'messages', 'log', 'runLog']) {
      expect(keys).not.toContain(forbidden);
    }
  });
});
