'use client';

/** The fleet controller's one-line badge beside the fleet bar (spec 155). */

import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { FleetControllerSnapshot } from './fleet-controller-types';

export interface FleetControllerBadgeProps {
  snapshot?: FleetControllerSnapshot;
  onClick?: () => void;
}

export function FleetControllerBadge({ snapshot, onClick }: FleetControllerBadgeProps) {
  const { t } = useTranslation('web');
  if (!snapshot) return null;
  return (
    <Button
      type="button"
      variant={snapshot.holds.length > 0 ? 'secondary' : 'outline'}
      size="sm"
      className="h-7 px-2 text-[11px]"
      onClick={onClick}
      data-testid="fleet-controller-badge"
    >
      {t('fleetController.badge', {
        mode: t(`fleetController.mode.${snapshot.mode}`),
        holds: snapshot.holds.length,
        proposals: snapshot.proposals.length,
      })}
    </Button>
  );
}
