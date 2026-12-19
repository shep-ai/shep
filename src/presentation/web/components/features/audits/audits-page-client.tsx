'use client';

/**
 * AuditsPageClient — the /audits page (spec 154): what the independent audit
 * of approvals made without a person found, every audited approval, and one
 * audit's findings and proposal with the actions core allows. Offers the
 * same actions as `shep fleet audits`.
 */

import { useState, useTransition } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import {
  ApprovalAuditVerdict,
  type ApprovalAuditAction,
} from '@shepai/core/domain/generated/output';
import { resolveApprovalAudit, runApprovalAudit } from '@/app/actions/approval-audits';
import type { ActionOutcome } from '@/lib/action-outcome';
import { AuditSummaryCard } from './audit-summary-card';
import { AuditDetailSheet } from './audit-detail-sheet';
import { auditValueKey, shortId, type AuditRow, type AuditSummary } from './audit-types';

export interface AuditsPageClientProps {
  rows: readonly AuditRow[];
  summary?: AuditSummary;
  onlyDisagreements?: boolean;
  loadError?: string;
}

export function AuditsPageClient({
  rows,
  summary,
  onlyDisagreements = false,
  loadError,
}: AuditsPageClientProps) {
  const { t } = useTranslation('web');
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const selected = rows.find((r) => r.id === selectedId) ?? null;

  function after(outcome: ActionOutcome, success: string) {
    if (outcome.ok) {
      toast.success(success);
      router.refresh();
    } else {
      toast.error(outcome.error);
    }
  }

  function act(audit: AuditRow, action: ApprovalAuditAction) {
    startTransition(async () => {
      after(await resolveApprovalAudit(audit.id, action), t(`audits.done.${action}`));
      setSelectedId(null);
    });
  }

  function run(audit: AuditRow) {
    startTransition(async () => after(await runApprovalAudit(audit.id), t('audits.done.run')));
  }

  const filterLink = (only: boolean, key: string) => (
    <Link
      href={(only ? '/audits?disagreements=1' : '/audits') as Route}
      data-testid={`audits-filter-${key}`}
      aria-current={only === onlyDisagreements ? 'page' : undefined}
      className={`rounded-md px-2 py-1 text-xs ${
        only === onlyDisagreements ? 'bg-foreground text-background' : 'text-muted-foreground'
      }`}
    >
      {t(`audits.filters.${key}`)}
    </Link>
  );

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-6" data-testid="audits-page">
      <header>
        <h1 className="text-xl font-semibold">{t('audits.title')}</h1>
        <p className="text-muted-foreground text-sm">{t('audits.description')}</p>
      </header>
      <AuditSummaryCard
        {...(summary ? { summary } : {})}
        {...(loadError ? { error: loadError } : {})}
      />
      <div
        className="flex items-center gap-1"
        role="navigation"
        aria-label={t('audits.filters.label')}
      >
        {filterLink(false, 'all')}
        {filterLink(true, 'disagreements')}
      </div>
      {rows.length === 0 && !loadError ? (
        <p className="text-muted-foreground text-sm" data-testid="audits-empty">
          {t('audits.empty')}
        </p>
      ) : (
        <ul className="bg-card divide-y rounded-lg border" data-testid="audits-list">
          {rows.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="hover:bg-muted/50 flex w-full items-center gap-3 px-4 py-2 text-left text-sm"
                data-testid={`audit-row-${shortId(row.id)}`}
                onClick={() => setSelectedId(row.id)}
              >
                <span className="font-mono text-xs">{shortId(row.id)}</span>
                <span className="w-24">{t(auditValueKey('gate', row.gate))}</span>
                <span className="text-muted-foreground flex-1 truncate">
                  {row.featureName ?? row.featureId}
                </span>
                <span
                  className={
                    row.verdict === ApprovalAuditVerdict.Disagree
                      ? 'text-amber-800 dark:text-amber-300'
                      : 'text-muted-foreground'
                  }
                >
                  {row.verdict
                    ? t(auditValueKey('verdict', row.verdict))
                    : t(auditValueKey('status', row.status))}
                </span>
                <span className="text-muted-foreground w-24 text-right text-xs">
                  {t(auditValueKey('resolution', row.resolution))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <AuditDetailSheet
        audit={selected}
        pending={isPending}
        onAction={act}
        onRun={run}
        onClose={() => setSelectedId(null)}
      />
    </div>
  );
}
