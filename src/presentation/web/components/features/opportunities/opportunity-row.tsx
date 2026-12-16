'use client';

/**
 * OpportunityRow — one ranked opportunity (spec 126): whether it is in this
 * week's line, its value per review hour, the evidence behind it, and the
 * decisions that can still be made. When the board calibrated estimates from
 * outcomes (spec 153) it shows the stored and the calibrated estimate.
 */

import { formatEvidence } from './format-evidence';
import { useTranslation } from 'react-i18next';
import type { ScoredOpportunity } from '@shepai/core/domain/shared/opportunity-score';
import type { EstimateCalibration } from '@shepai/core/domain/shared/estimate-calibration';
import { OpportunitySource } from '@shepai/core/domain/generated/output';
import { Badge } from '@/components/ui/badge';
import type { RunAction } from '@/hooks/use-run-action';
import { OpportunityActions } from './opportunity-actions';
import { formatCalibrated } from './format-calibrated';

const SCORE_DIGITS = 2;
const PERCENT = 100;

export interface OpportunityRowProps {
  scored: ScoredOpportunity;
  inLine: boolean;
  projects: { id: string; name: string }[];
  run: RunAction;
  /** The calibration the board applied, to say where calibrated estimates came from. */
  calibration?: EstimateCalibration;
}

export function OpportunityRow({
  scored,
  inLine,
  projects,
  run,
  calibration,
}: OpportunityRowProps) {
  const { t } = useTranslation('web');
  const { opportunity, evidence, estimate } = scored;
  const hours = formatCalibrated(estimate.reviewHours, estimate.calibratedReviewHours);
  const confidence = formatCalibrated(
    Math.round(estimate.confidence * PERCENT),
    Math.round(estimate.calibratedConfidence * PERCENT)
  );
  const calibrated =
    estimate.calibratedReviewHours !== estimate.reviewHours ||
    estimate.calibratedConfidence !== estimate.confidence;
  return (
    <li
      data-testid={`opportunity-${opportunity.id}`}
      className="bg-card flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border px-3 py-2 text-xs"
    >
      <span
        className={inLine ? 'bg-primary size-2 rounded-full' : 'bg-muted size-2 rounded-full'}
        title={t(inLine ? 'opportunities.row.inLine' : 'opportunities.row.outOfLine')}
        aria-label={t(inLine ? 'opportunities.row.inLine' : 'opportunities.row.outOfLine')}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{opportunity.title}</span>
          <Badge variant="outline" className="text-[10px]">
            {t(`opportunities.status.${opportunity.status}`)}
          </Badge>
          {opportunity.source && opportunity.source !== OpportunitySource.Manual ? (
            <Badge variant="secondary" className="text-[10px]">
              {t(`opportunities.source.${opportunity.source}`)}
            </Badge>
          ) : null}
          {opportunity.strategic ? (
            <Badge variant="secondary" className="text-[10px]">
              {t('opportunities.row.strategic')}
            </Badge>
          ) : null}
        </div>
        <p className="text-muted-foreground mt-0.5">{formatEvidence(t, evidence)}</p>
        {opportunity.brief ? (
          <p className="text-muted-foreground mt-0.5 line-clamp-2" title={opportunity.brief}>
            {opportunity.brief}
          </p>
        ) : null}
      </div>
      <div className="text-right">
        <div className="text-sm font-semibold tabular-nums">
          {scored.score.toFixed(SCORE_DIGITS)}
        </div>
        <div
          className="text-muted-foreground"
          {...(calibrated
            ? {
                'data-testid': `opportunity-calibrated-${opportunity.id}`,
                title: t('opportunities.row.calibrated', { timed: calibration?.timed ?? 0 }),
              }
            : {})}
        >
          {t('opportunities.row.cost', { hours, confidence })}
        </div>
      </div>
      <OpportunityActions opportunity={opportunity} projects={projects} run={run} />
    </li>
  );
}
