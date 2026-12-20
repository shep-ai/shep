'use client';

/**
 * A list of fleet controller decisions (spec 155): proposals carry their Apply
 * action, recent decisions are read-only. Rationales are model output and are
 * rendered as plain text.
 */

import { useTranslation } from 'react-i18next';
import { Badge } from '@/components/ui/badge';
import { FleetControllerActionButton, actionKey } from './fleet-controller-action-button';
import type { ControllerDecisionRow } from './fleet-controller-types';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';

export interface FleetControllerDecisionsProps {
  title: string;
  empty: string;
  decisions: ControllerDecisionRow[];
  actions?: FleetControllerActionItem[];
  pending?: string;
  onAction?: (item: FleetControllerActionItem) => void;
  testId: string;
}

export function FleetControllerDecisions({
  title,
  empty,
  decisions,
  actions = [],
  pending,
  onAction,
  testId,
}: FleetControllerDecisionsProps) {
  const { t } = useTranslation('web');
  return (
    <section aria-label={title} data-testid={testId}>
      <h4 className="text-xs font-semibold">{title}</h4>
      {decisions.length === 0 ? (
        <p className="text-muted-foreground text-xs">{empty}</p>
      ) : (
        <ul className="space-y-1">
          {decisions.map((decision) => {
            const apply = actions.find((a) => a.targetId === decision.id);
            return (
              <li key={decision.id} className="flex items-start justify-between gap-2 text-xs">
                <div>
                  <div className="flex items-center gap-1">
                    <Badge variant="outline" className="text-[10px]">
                      {t(`fleetController.kind.${decision.kind}`)}
                    </Badge>
                    <span className="text-muted-foreground">
                      {t(`fleetController.status.${decision.status}`)}
                    </span>
                  </div>
                  <p className="text-muted-foreground mt-0.5">{decision.rationale}</p>
                </div>
                {apply && onAction ? (
                  <FleetControllerActionButton
                    item={apply}
                    pending={pending === actionKey(apply)}
                    onAction={onAction}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
