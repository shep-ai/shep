/** Story fixtures for the /audits components (spec 154). */

import {
  ApprovalAuditAction,
  ApprovalAuditEvidenceSource,
  ApprovalAuditResolution,
  ApprovalAuditSeverity,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  AuditorIndependence,
  AutomaticApprovalMechanism,
  GuardrailGateType,
} from '@shepai/core/domain/generated/output';
import type { AuditRow, AuditSummary } from './audit-types';

export const DISAGREEMENT: AuditRow = {
  id: '3f2a9c1e-0000-4000-8000-000000000001',
  featureId: 'feat-login',
  featureName: 'Add login page',
  gate: GuardrailGateType.merge,
  mechanism: AutomaticApprovalMechanism.GuardrailAutoApprove,
  status: ApprovalAuditStatus.Completed,
  verdict: ApprovalAuditVerdict.Disagree,
  severity: ApprovalAuditSeverity.High,
  independence: AuditorIndependence.DifferentModel,
  evidenceSource: ApprovalAuditEvidenceSource.Checkpoint,
  findings: ['The change edits auth/session.ts, which the rule does not block.'],
  proposal: 'block auth/** in rule merge-small',
  resolution: ApprovalAuditResolution.Open,
  holdsMerge: true,
  approvedAt: '2026-12-01T10:00:00.000Z',
  actions: [
    ApprovalAuditAction.Acknowledge,
    ApprovalAuditAction.Dismiss,
    ApprovalAuditAction.Apply,
  ],
  canRun: false,
};

export const AGREEMENT: AuditRow = {
  ...DISAGREEMENT,
  id: '7b1c0d2e-0000-4000-8000-000000000002',
  featureName: 'Fix typo in README',
  gate: GuardrailGateType.plan,
  mechanism: AutomaticApprovalMechanism.SupervisorAutonomous,
  verdict: ApprovalAuditVerdict.Agree,
  severity: undefined,
  findings: ['Plan matches the request.'],
  proposal: undefined,
  holdsMerge: false,
  actions: [ApprovalAuditAction.Acknowledge, ApprovalAuditAction.Dismiss],
};

export const PENDING: AuditRow = {
  ...AGREEMENT,
  id: '9c4d1e2f-0000-4000-8000-000000000003',
  status: ApprovalAuditStatus.Pending,
  verdict: undefined,
  findings: [],
  actions: [],
  canRun: true,
};

export const SUMMARY: AuditSummary = {
  recorded: 12,
  sampled: 6,
  audited: 4,
  inconclusive: 1,
  skipped: 1,
  disagreed: 1,
  disagreementRate: 0.25,
  coverage: 4 / 6,
  openHolds: 1,
  independence: {
    [AuditorIndependence.DifferentAgent]: 0,
    [AuditorIndependence.DifferentModel]: 4,
    [AuditorIndependence.FreshContext]: 1,
  },
  windowDays: 30,
};

export const EMPTY_SUMMARY: AuditSummary = {
  ...SUMMARY,
  recorded: 0,
  sampled: 0,
  audited: 0,
  inconclusive: 0,
  skipped: 0,
  disagreed: 0,
  disagreementRate: undefined,
  coverage: undefined,
  openHolds: 0,
};
