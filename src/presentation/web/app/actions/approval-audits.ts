'use server';

/**
 * Server actions for the /audits page (spec 154). Each calls one use case and
 * refuses with FEATURE_OFF_ERROR while the approvalAudit flag is off, so the
 * actions cannot be reached by id with the page hidden.
 */

import { resolve } from '@/lib/server-container';
import { attemptOutcome, type ActionOutcome } from '@/lib/action-outcome';
import { FEATURE_OFF_ERROR, isFeatureOn } from '@/lib/feature-gate';
import type { ApprovalAuditAction } from '@shepai/core/domain/generated/output';
import type { ResolveApprovalAuditUseCase } from '@shepai/core/application/use-cases/approval-audit/resolve-approval-audit.use-case';
import type { RunApprovalAuditUseCase } from '@shepai/core/application/use-cases/approval-audit/run-approval-audit.use-case';

const ACTOR = 'user:web';

export async function resolveApprovalAudit(
  auditId: string,
  action: ApprovalAuditAction
): Promise<ActionOutcome> {
  if (!isFeatureOn('approvalAudit')) return { ok: false, error: FEATURE_OFF_ERROR };
  return attemptOutcome(async () => {
    const r = await resolve<ResolveApprovalAuditUseCase>('ResolveApprovalAuditUseCase').execute({
      auditId,
      action,
      actor: ACTOR,
    });
    return r.ok ? { ok: true } : { ok: false, error: r.reason };
  });
}

export async function runApprovalAudit(auditId: string): Promise<ActionOutcome> {
  if (!isFeatureOn('approvalAudit')) return { ok: false, error: FEATURE_OFF_ERROR };
  return attemptOutcome(async () => {
    const audit =
      await resolve<RunApprovalAuditUseCase>('RunApprovalAuditUseCase').auditOne(auditId);
    return audit ? { ok: true } : { ok: false, error: 'This audit cannot run now.' };
  });
}
