import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  DEFAULT_AUDIT_SUMMARY_WINDOW_DAYS,
  GetApprovalAuditSummaryUseCase,
} from '@/application/use-cases/approval-audit/get-approval-audit-summary.use-case.js';
import { ListApprovalAuditsUseCase } from '@/application/use-cases/approval-audit/list-approval-audits.use-case.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism as M,
  GuardrailGateType as G,
  GuardrailTighteningKind,
  SupervisorScopeType,
  type ApprovalAudit,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-31T10:00:00Z');
const DAY = 24 * 60 * 60_000;

function audit(id: string, overrides: Partial<ApprovalAudit> = {}): ApprovalAudit {
  const at = new Date(NOW.getTime() - DAY);
  return {
    id,
    featureId: 'f1',
    agentRunId: 'r',
    gate: G.merge,
    mechanism: M.GuardrailAutoApprove,
    scopeType: SupervisorScopeType.repo,
    scopeId: '/work/pay',
    approvedAt: at,
    sampled: true,
    alwaysAudit: true,
    status: ApprovalAuditStatus.Completed,
    verdict: ApprovalAuditVerdict.Agree,
    holdsMerge: false,
    resolution: ApprovalAuditResolution.Open,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  };
}

describe('GetApprovalAuditSummaryUseCase', () => {
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let features: { list: ReturnType<typeof vi.fn> };
  let spaces: { executeMany: ReturnType<typeof vi.fn> };
  let useCase: GetApprovalAuditSummaryUseCase;

  beforeEach(() => {
    audits = createFakeApprovalAuditRepository([
      audit('a1'),
      audit('d1', { verdict: ApprovalAuditVerdict.Disagree, featureId: 'f2', scopeId: '/me/blog' }),
      audit('old', { approvedAt: new Date(NOW.getTime() - 90 * DAY) }),
    ]);
    const s = createDefaultSettings();
    settingsRepo = createMockSettingsRepository({
      load: vi
        .fn()
        .mockResolvedValue({ ...s, featureFlags: { ...s.featureFlags!, approvalAudit: true } }),
    });
    features = {
      list: vi.fn().mockResolvedValue([
        { id: 'f1', repositoryPath: '/work/pay' },
        { id: 'f2', repositoryPath: '/me/blog' },
      ]),
    };
    spaces = {
      executeMany: vi.fn(async (paths: string[]) =>
        paths.map((p) => ({ space: { id: p.startsWith('/work') ? 'space-acme' : 'space-me' } }))
      ),
    };
    useCase = new GetApprovalAuditSummaryUseCase(
      audits as never,
      settingsRepo as never,
      features as never,
      spaces as never
    );
  });

  it('summarises the window across the install', async () => {
    const summary = await useCase.execute({ now: NOW });
    expect(summary).toMatchObject({
      windowDays: DEFAULT_AUDIT_SUMMARY_WINDOW_DAYS,
      audited: 2,
      disagreed: 1,
      disagreementRate: 0.5,
    });
  });

  it('narrows to a policy scope or a space', async () => {
    expect(
      await useCase.execute({ now: NOW, scopeType: SupervisorScopeType.repo, scopeId: '/me/blog' })
    ).toMatchObject({ audited: 1, disagreed: 1 });
    expect(await useCase.execute({ now: NOW, spaceId: 'space-acme' })).toMatchObject({
      audited: 1,
      disagreed: 0,
      spaceId: 'space-acme',
    });
  });

  it('honours a longer window', async () => {
    expect(await useCase.execute({ now: NOW, windowDays: 120 })).toMatchObject({ audited: 3 });
  });

  it('is undefined with the flag off', async () => {
    settingsRepo.load.mockResolvedValue(createDefaultSettings());
    expect(await useCase.execute({ now: NOW })).toBeUndefined();
  });
});

describe('ListApprovalAuditsUseCase', () => {
  it('lists views with the feature name and the proposal described, newest first', async () => {
    const audits = createFakeApprovalAuditRepository([
      audit('a1'),
      audit('d1', {
        verdict: ApprovalAuditVerdict.Disagree,
        approvedAt: NOW,
        proposalKind: GuardrailTighteningKind.RequireCiPass,
        proposalRuleId: 'r1',
      }),
    ]);
    const s = createDefaultSettings();
    const settingsRepo = createMockSettingsRepository({
      load: vi
        .fn()
        .mockResolvedValue({ ...s, featureFlags: { ...s.featureFlags!, approvalAudit: true } }),
    });
    const features = { findById: vi.fn(async (id: string) => ({ id, name: `Feature ${id}` })) };
    const list = new ListApprovalAuditsUseCase(
      audits as never,
      settingsRepo as never,
      features as never
    );
    const views = await list.execute({ verdict: ApprovalAuditVerdict.Disagree });
    expect(views).toEqual([
      expect.objectContaining({
        audit: expect.objectContaining({ id: 'd1' }),
        featureName: 'Feature f1',
        proposal: 'require passing CI in rule r1',
      }),
    ]);
    expect((await list.get('a1'))?.audit.id).toBe('a1');
    settingsRepo.load.mockResolvedValue(createDefaultSettings());
    expect(await list.execute({})).toBeUndefined();
  });
});
