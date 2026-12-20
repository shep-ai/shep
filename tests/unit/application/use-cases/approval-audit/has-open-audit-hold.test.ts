import 'reflect-metadata';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HasOpenAuditHoldUseCase } from '@/application/use-cases/approval-audit/has-open-audit-hold.use-case.js';
import { createMockSettingsRepository } from '../../../../helpers/settings-repository.mock.js';
import { createFakeApprovalAuditRepository } from '../../../../helpers/approval-audit-repository.fake.js';
import { createDefaultSettings } from '@/domain/factories/settings-defaults.factory.js';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AutomaticApprovalMechanism,
  GuardrailGateType,
  GuardrailTighteningPolicy,
  SupervisorScopeType,
  type ApprovalAudit,
  type Settings,
} from '@/domain/generated/output.js';

const NOW = new Date('2026-12-01T10:00:00Z');
const HOLD: ApprovalAudit = {
  id: 'a',
  featureId: 'feat-1',
  agentRunId: 'r',
  gate: GuardrailGateType.plan,
  mechanism: AutomaticApprovalMechanism.SupervisorAutonomous,
  scopeType: SupervisorScopeType.global,
  approvedAt: NOW,
  sampled: true,
  alwaysAudit: true,
  status: ApprovalAuditStatus.Completed,
  verdict: ApprovalAuditVerdict.Disagree,
  holdsMerge: true,
  resolution: ApprovalAuditResolution.Open,
  createdAt: NOW,
  updatedAt: NOW,
};

function settings(on: boolean, hold: boolean): Settings {
  const s = createDefaultSettings();
  return {
    ...s,
    featureFlags: { ...s.featureFlags!, approvalAudit: on },
    approvalAudit: {
      sampleRate: 0.2,
      maxAuditsPerDay: 20,
      holdMergeOnDisagreement: hold,
      tighteningPolicy: GuardrailTighteningPolicy.Propose,
    },
  };
}

describe('HasOpenAuditHoldUseCase', () => {
  let audits: ReturnType<typeof createFakeApprovalAuditRepository>;
  let settingsRepo: ReturnType<typeof createMockSettingsRepository>;
  let useCase: HasOpenAuditHoldUseCase;

  beforeEach(() => {
    audits = createFakeApprovalAuditRepository([HOLD]);
    settingsRepo = createMockSettingsRepository({
      load: vi.fn().mockResolvedValue(settings(true, true)),
    });
    useCase = new HasOpenAuditHoldUseCase(audits as never, settingsRepo as never);
  });

  it('holds an open disagreement', async () => {
    expect(await useCase.execute('feat-1')).toBe(true);
    expect(await useCase.execute('feat-2')).toBe(false);
  });

  it('does not hold with the flag off or holding turned off', async () => {
    settingsRepo.load.mockResolvedValue(settings(false, true));
    expect(await useCase.execute('feat-1')).toBe(false);
    settingsRepo.load.mockResolvedValue(settings(true, false));
    expect(await useCase.execute('feat-1')).toBe(false);
  });

  it('does not hold once a person resolved it', async () => {
    audits.rows[0] = { ...HOLD, resolution: ApprovalAuditResolution.Dismissed, holdsMerge: false };
    expect(await useCase.execute('feat-1')).toBe(false);
  });
});
