'use client';

/**
 * AuditSummaryCard (spec 154): what independent audits of approvals made
 * without a person add up to — the disagreement rate, coverage, skips, open
 * merge holds and how independent the auditors were.
 */

import { ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AuditorIndependence } from '@shepai/core/domain/generated/output';
import { PERCENT, type AuditSummary } from './audit-types';

export interface AuditSummaryCardProps {
  summary?: AuditSummary;
  loading?: boolean;
  error?: string;
}

function percent(value: number | undefined): string {
  return value === undefined ? '—' : `${Math.round(value * PERCENT)}%`;
}

export function AuditSummaryCard({ summary, loading, error }: AuditSummaryCardProps) {
  const { t } = useTranslation('web');
  const stat = (key: string, value: string, attention = false) => (
    <div key={key} className="flex flex-col gap-0.5">
      <span className="text-muted-foreground text-[11px]">{t(`audits.summary.${key}`)}</span>
      <span
        data-testid={`audit-summary-${key}`}
        className={`text-lg font-semibold ${attention ? 'text-amber-700 dark:text-amber-400' : ''}`}
      >
        {value}
      </span>
    </div>
  );
  return (
    <section className="bg-card rounded-lg border p-4" data-testid="audit-summary-card">
      <div className="mb-3 flex items-center gap-2">
        <ShieldCheck className="text-muted-foreground h-4 w-4" />
        <h2 className="text-sm font-semibold">
          {t('audits.summary.title', { days: summary?.windowDays ?? '' })}
        </h2>
      </div>
      {error ? (
        <p className="text-destructive text-sm">{error}</p>
      ) : loading || !summary ? (
        <p className="text-muted-foreground text-sm">{t('audits.loading')}</p>
      ) : summary.recorded === 0 ? (
        <p className="text-muted-foreground text-sm">{t('audits.summary.empty')}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {stat('rate', percent(summary.disagreementRate), (summary.disagreementRate ?? 0) > 0)}
            {stat('audited', String(summary.audited))}
            {stat('coverage', percent(summary.coverage))}
            {stat('skipped', String(summary.skipped))}
            {stat('holds', String(summary.openHolds), summary.openHolds > 0)}
          </div>
          <p className="text-muted-foreground mt-3 text-[11px]">
            {t('audits.summary.independence', {
              agent: summary.independence[AuditorIndependence.DifferentAgent],
              model: summary.independence[AuditorIndependence.DifferentModel],
              fresh: summary.independence[AuditorIndependence.FreshContext],
            })}
          </p>
        </>
      )}
    </section>
  );
}
