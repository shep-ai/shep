'use server';

/**
 * Server actions for the fleet controller (spec 155). Each calls
 * ManageFleetControllerUseCase and refuses with FEATURE_OFF_ERROR while the
 * fleetController flag is off, so nothing can be reached by id with the
 * controller hidden.
 */

import { resolve } from '@/lib/server-container';
import { attemptOutcome, type ActionOutcome } from '@/lib/action-outcome';
import { FEATURE_OFF_ERROR, isFeatureOn } from '@/lib/feature-gate';
import type { FleetControllerAction } from '@shepai/core/domain/generated/output';
import type { ManageFleetControllerUseCase } from '@shepai/core/application/use-cases/fleet/controller/manage-fleet-controller.use-case';
import {
  toControllerSnapshot,
  type FleetControllerSnapshot,
} from '@/components/fleet/fleet-controller-types';

export async function getFleetControllerSnapshot(): Promise<FleetControllerSnapshot | undefined> {
  if (!isFeatureOn('fleetController')) return undefined;
  const view = await resolve<ManageFleetControllerUseCase>('ManageFleetControllerUseCase').get();
  return toControllerSnapshot(view);
}

export async function performFleetControllerAction(
  action: FleetControllerAction,
  targetId?: string
): Promise<ActionOutcome> {
  if (!isFeatureOn('fleetController')) return { ok: false, error: FEATURE_OFF_ERROR };
  return attemptOutcome(async () => {
    const result = await resolve<ManageFleetControllerUseCase>(
      'ManageFleetControllerUseCase'
    ).perform({ action, ...(targetId && { targetId }) });
    return result.ok ? { ok: true } : { ok: false, error: result.message };
  });
}
