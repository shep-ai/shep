'use client';

/** The fleet controller's active holds, each with its Lift action (spec 155). */

import { useTranslation } from 'react-i18next';
import { FleetControllerActionButton, actionKey } from './fleet-controller-action-button';
import type { ControllerHoldRow } from './fleet-controller-types';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';

export interface FleetControllerHoldsProps {
  holds: ControllerHoldRow[];
  actions: FleetControllerActionItem[];
  pending?: string;
  onAction: (item: FleetControllerActionItem) => void;
}

export function FleetControllerHolds({
  holds,
  actions,
  pending,
  onAction,
}: FleetControllerHoldsProps) {
  const { t } = useTranslation('web');
  return (
    <section aria-label={t('fleetController.holds')} data-testid="fleet-controller-holds">
      <h4 className="text-xs font-semibold">{t('fleetController.holds')}</h4>
      {holds.length === 0 ? (
        <p className="text-muted-foreground text-xs">{t('fleetController.noHolds')}</p>
      ) : (
        <ul className="space-y-1">
          {holds.map((hold) => {
            const lift = actions.find((a) => a.targetId === hold.id);
            return (
              <li key={hold.id} className="flex items-start justify-between gap-2 text-xs">
                <div>
                  <span className="font-medium">
                    {t(`fleetController.scope.${hold.scope}`)}: {hold.target}
                  </span>{' '}
                  <span className="text-muted-foreground">
                    {t('fleetController.holdUntil', {
                      time: new Date(hold.expiresAt).toLocaleTimeString(),
                    })}
                  </span>
                  <p className="text-muted-foreground">{hold.reason}</p>
                </div>
                {lift ? (
                  <FleetControllerActionButton
                    item={lift}
                    pending={pending === actionKey(lift)}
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
