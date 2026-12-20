import { resolve } from '@/lib/server-container';
import { requireFeaturePage } from '@/lib/require-feature-page';
import { errorMessage } from '@/lib/action-outcome';
import { ApprovalAuditVerdict } from '@shepai/core/domain/generated/output';
import { auditActions, canRunAudit } from '@shepai/core/domain/shared/approval-audit';
import type {
  ApprovalAuditView,
  ListApprovalAuditsUseCase,
} from '@shepai/core/application/use-cases/approval-audit/list-approval-audits.use-case';
import type { GetApprovalAuditSummaryUseCase } from '@shepai/core/application/use-cases/approval-audit/get-approval-audit-summary.use-case';
import { AuditsPageClient } from '@/components/features/audits/audits-page-client';
import type { AuditRow, AuditSummary } from '@/components/features/audits/audit-types';

export const dynamic = 'force-dynamic';

interface AuditsPageProps {
  searchParams: Promise<{ disagreements?: string }>;
}

function toRow(view: ApprovalAuditView): AuditRow {
  const a = view.audit;
  return {
    id: a.id,
    featureId: a.featureId,
    ...(view.featureName !== undefined && { featureName: view.featureName }),
    gate: a.gate,
    mechanism: a.mechanism,
    status: a.status,
    ...(a.verdict !== undefined && { verdict: a.verdict }),
    ...(a.severity !== undefined && { severity: a.severity }),
    ...(a.independence !== undefined && { independence: a.independence }),
    ...(a.evidenceSource !== undefined && { evidenceSource: a.evidenceSource }),
    findings: a.findings ?? [],
    ...(view.proposal !== undefined && { proposal: view.proposal }),
    resolution: a.resolution,
    holdsMerge: a.holdsMerge,
    approvedAt: new Date(a.approvedAt).toISOString(),
    actions: auditActions(a),
    canRun: canRunAudit(a),
  };
}

/** The /audits page (spec 154): the disagreement rate, then every audited approval. */
export default async function AuditsPage({ searchParams }: AuditsPageProps) {
  requireFeaturePage('approvalAudit');
  const { disagreements } = await searchParams;
  const onlyDisagreements = disagreements === '1';
  let rows: AuditRow[] = [];
  let summary: AuditSummary | undefined;
  let loadError: string | undefined;
  try {
    const views = await resolve<ListApprovalAuditsUseCase>('ListApprovalAuditsUseCase').execute(
      onlyDisagreements ? { verdict: ApprovalAuditVerdict.Disagree } : {}
    );
    rows = (views ?? []).map(toRow);
    summary = await resolve<GetApprovalAuditSummaryUseCase>(
      'GetApprovalAuditSummaryUseCase'
    ).execute();
  } catch (cause: unknown) {
    loadError = errorMessage(cause);
  }
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[#eef0f3] dark:bg-[#111113]">
      <AuditsPageClient
        rows={rows}
        onlyDisagreements={onlyDisagreements}
        {...(summary ? { summary } : {})}
        {...(loadError ? { loadError } : {})}
      />
    </div>
  );
}
