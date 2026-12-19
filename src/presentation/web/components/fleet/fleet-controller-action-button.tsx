'use client';

/** One button for one item of the controller's shared action list (spec 155). */

import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';

export interface FleetControllerActionButtonProps {
  item: FleetControllerActionItem;
  pending: boolean;
  onAction: (item: FleetControllerActionItem) => void;
}

export function actionKey(item: FleetControllerActionItem): string {
  return `${item.action}:${item.targetId ?? ''}`;
}

export function FleetControllerActionButton({
  item,
  pending,
  onAction,
}: FleetControllerActionButtonProps) {
  const { t } = useTranslation('web');
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7 px-2 text-xs"
      disabled={pending}
      onClick={() => onAction(item)}
      data-testid={`fleet-controller-${item.action}${item.targetId ? `-${item.targetId}` : ''}`}
    >
      {t(`fleetController.actions.${item.action}`)}
    </Button>
  );
}
