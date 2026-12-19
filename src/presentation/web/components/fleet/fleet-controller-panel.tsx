'use client';

/**
 * FleetControllerPanel (spec 155) — the fleet controller in the triage
 * drawer: its mode and mode switch, the next-up order with value hints, the
 * active holds, Advisory proposals and recent decisions. Every button comes
 * from the core action list, so the web offers exactly what the CLI and TUI
 * offer.
 */

import { useTranslation } from 'react-i18next';
import { Skeleton } from '@/components/ui/skeleton';
import { FleetControllerAction } from '@shepai/core/domain/generated/output';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';
import { FleetControllerActionButton, actionKey } from './fleet-controller-action-button';
import { FleetControllerHolds } from './fleet-controller-holds';
import { FleetControllerDecisions } from './fleet-controller-decisions';
import type { ControllerQueueRow, FleetControllerSnapshot } from './fleet-controller-types';

const SCORE_DIGITS = 2;
const GLOBAL_ACTIONS = new Set<FleetControllerAction>([
  FleetControllerAction.SwitchToAdvisory,
  FleetControllerAction.SwitchToAutonomous,
  FleetControllerAction.ClearPlan,
]);

export interface FleetControllerPanelProps {
  snapshot?: FleetControllerSnapshot;
  loading?: boolean;
  error?: string;
  /** `actionKey` of the action in flight. */
  pending?: string;
  onAction: (item: FleetControllerActionItem) => void;
}

function QueueRow({ row }: { row: ControllerQueueRow }) {
  const { t } = useTranslation('web');
  const hints = [
    row.priority ? t('fleetController.priority', { priority: row.priority }) : undefined,
    row.score !== undefined
      ? t('fleetController.score', { score: row.score.toFixed(SCORE_DIGITS) })
      : undefined,
    row.held ? t('fleetController.held') : undefined,
  ].filter(Boolean);
  return (
    <li className="text-xs" data-testid={`fleet-controller-queue-${row.featureId}`}>
      {row.position}. {row.name}
      {hints.length > 0 ? (
        <span className="text-muted-foreground"> ({hints.join(', ')})</span>
      ) : null}
    </li>
  );
}

export function FleetControllerPanel({
  snapshot,
  loading = false,
  error,
  pending,
  onAction,
}: FleetControllerPanelProps) {
  const { t } = useTranslation('web');

  if (loading) {
    return (
      <div role="status" aria-label={t('fleetController.loading')} aria-busy="true">
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (error) {
    return (
      <p role="alert" className="text-destructive text-xs">
        {t('fleetController.error')}: {error}
      </p>
    );
  }
  if (!snapshot) return null;

  const of = (action: FleetControllerAction) => snapshot.actions.filter((a) => a.action === action);

  return (
    <section
      className="space-y-3 rounded-lg border p-3"
      aria-label={t('fleetController.title')}
      data-testid="fleet-controller-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">{t('fleetController.title')}</h3>
          <p className="text-muted-foreground text-xs">
            {t('fleetController.modeLabel', { mode: t(`fleetController.mode.${snapshot.mode}`) })}
          </p>
        </div>
        <div className="flex gap-1">
          {snapshot.actions
            .filter((a) => GLOBAL_ACTIONS.has(a.action))
            .map((item) => (
              <FleetControllerActionButton
                key={actionKey(item)}
                item={item}
                pending={pending === actionKey(item)}
                onAction={onAction}
              />
            ))}
        </div>
      </div>

      <section aria-label={t('fleetController.nextUp')}>
        <h4 className="text-xs font-semibold">{t('fleetController.nextUp')}</h4>
        {snapshot.queue.length === 0 ? (
          <p className="text-muted-foreground text-xs">{t('fleetController.emptyQueue')}</p>
        ) : (
          <ol className="space-y-0.5">
            {snapshot.queue.map((row) => (
              <QueueRow key={row.featureId} row={row} />
            ))}
          </ol>
        )}
      </section>

      <FleetControllerHolds
        holds={snapshot.holds}
        actions={of(FleetControllerAction.LiftHold)}
        pending={pending}
        onAction={onAction}
      />

      <FleetControllerDecisions
        title={t('fleetController.proposals')}
        empty={t('fleetController.noProposals')}
        decisions={snapshot.proposals}
        actions={of(FleetControllerAction.ApplyProposal)}
        pending={pending}
        onAction={onAction}
        testId="fleet-controller-proposals"
      />

      <FleetControllerDecisions
        title={t('fleetController.recent')}
        empty={t('fleetController.noDecisions')}
        decisions={snapshot.recent}
        testId="fleet-controller-recent"
      />
    </section>
  );
}
