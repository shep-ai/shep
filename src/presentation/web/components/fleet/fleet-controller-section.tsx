'use client';

/**
 * FleetControllerSection (spec 155) — wires the controller panel to its
 * server action: one action in flight at a time, the outcome as a toast, then
 * a re-read of the fleet so every surface shows the result.
 */

import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { performFleetControllerAction } from '@/app/actions/fleet-controller';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';
import { FleetControllerPanel } from './fleet-controller-panel';
import { actionKey } from './fleet-controller-action-button';
import type { FleetControllerSnapshot } from './fleet-controller-types';

export interface FleetControllerSectionProps {
  snapshot?: FleetControllerSnapshot;
  loading?: boolean;
  /** Re-read the fleet after an action. */
  onChanged?: () => void;
}

export function FleetControllerSection({
  snapshot,
  loading,
  onChanged,
}: FleetControllerSectionProps) {
  const { t } = useTranslation('web');
  const [pending, setPending] = useState<string | undefined>(undefined);

  const handleAction = useCallback(
    async (item: FleetControllerActionItem) => {
      setPending(actionKey(item));
      try {
        const result = await performFleetControllerAction(item.action, item.targetId);
        if (result.ok) toast.success(t('fleetController.done'));
        else toast.error(result.error || t('fleetController.failed'));
        onChanged?.();
      } catch (error: unknown) {
        toast.error(error instanceof Error ? error.message : t('fleetController.failed'));
      } finally {
        setPending(undefined);
      }
    },
    [onChanged, t]
  );

  if (!snapshot && !loading) return null;
  return (
    <FleetControllerPanel
      snapshot={snapshot}
      loading={loading}
      pending={pending}
      onAction={(item) => void handleAction(item)}
    />
  );
}
