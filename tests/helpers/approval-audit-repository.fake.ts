/**
 * In-memory IApprovalAuditRepository (spec 154) with the same ordering and
 * filters as the SQLite repository, so use-case tests can assert on rows.
 */

import { vi, type Mock } from 'vitest';
import type {
  ApprovalAuditFilter,
  IApprovalAuditRepository,
} from '@/application/ports/output/repositories/approval-audit-repository.interface.js';
import {
  ApprovalAuditResolution,
  ApprovalAuditStatus,
  ApprovalAuditVerdict,
  type ApprovalAudit,
} from '@/domain/generated/output.js';

export type FakeApprovalAuditRepository = { [K in keyof IApprovalAuditRepository]: Mock } & {
  rows: ApprovalAudit[];
};

function byCreated(a: ApprovalAudit, b: ApprovalAudit): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
}

function matches(a: ApprovalAudit, f: ApprovalAuditFilter): boolean {
  return (
    (f.featureId === undefined || a.featureId === f.featureId) &&
    (f.featureIds === undefined || f.featureIds.includes(a.featureId)) &&
    (f.verdict === undefined || a.verdict === f.verdict) &&
    (f.resolution === undefined || a.resolution === f.resolution) &&
    (f.mechanism === undefined || a.mechanism === f.mechanism) &&
    (f.status === undefined || a.status === f.status) &&
    (f.scopeType === undefined || a.scopeType === f.scopeType) &&
    (f.scopeId === undefined || a.scopeId === f.scopeId) &&
    (f.since === undefined || a.approvedAt.getTime() >= f.since.getTime())
  );
}

export function createFakeApprovalAuditRepository(
  initial: ApprovalAudit[] = []
): FakeApprovalAuditRepository {
  const rows = initial.map((a) => ({ ...a }));
  const find = (id: string) => rows.find((r) => r.id === id);
  return {
    rows,
    create: vi.fn(async (audit: ApprovalAudit) => {
      if (find(audit.id)) throw new Error('UNIQUE constraint failed: approval_audits.id');
      rows.push({ ...audit });
    }),
    update: vi.fn(async (audit: ApprovalAudit) => {
      const i = rows.findIndex((r) => r.id === audit.id);
      if (i >= 0) rows[i] = { ...audit };
    }),
    findById: vi.fn(async (id: string) => {
      const row = find(id);
      return row ? { ...row } : null;
    }),
    listDue: vi.fn(async (limit?: number) =>
      rows
        .filter((r) => r.status === ApprovalAuditStatus.Pending)
        .sort(byCreated)
        .slice(0, limit ?? rows.length)
        .map((r) => ({ ...r }))
    ),
    listRunningBefore: vi.fn(async (before: Date) =>
      rows
        .filter(
          (r) =>
            r.status === ApprovalAuditStatus.Running && r.updatedAt.getTime() < before.getTime()
        )
        .sort(byCreated)
        .map((r) => ({ ...r }))
    ),
    list: vi.fn(async (filter: ApprovalAuditFilter = {}) =>
      rows
        .filter((r) => matches(r, filter))
        .sort((a, b) => b.approvedAt.getTime() - a.approvedAt.getTime() || b.id.localeCompare(a.id))
        .slice(0, filter.limit ?? rows.length)
        .map((r) => ({ ...r }))
    ),
    countAuditedSince: vi.fn(
      async (since: Date) =>
        rows.filter(
          (r) =>
            r.status === ApprovalAuditStatus.Running ||
            (r.status === ApprovalAuditStatus.Completed &&
              r.auditedAt !== undefined &&
              r.auditedAt.getTime() >= since.getTime())
        ).length
    ),
    findOpenHold: vi.fn(async (featureId: string) => {
      const row = rows
        .filter(
          (r) =>
            r.featureId === featureId &&
            r.verdict === ApprovalAuditVerdict.Disagree &&
            (r.resolution === ApprovalAuditResolution.Open ||
              r.resolution === ApprovalAuditResolution.Applied) &&
            r.holdsMerge
        )
        .sort((a, b) => b.approvedAt.getTime() - a.approvedAt.getTime())[0];
      return row ? { ...row } : null;
    }),
  };
}
