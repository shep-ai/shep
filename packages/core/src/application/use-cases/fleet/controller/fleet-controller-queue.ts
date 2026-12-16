/**
 * The queue as the fleet controller's surfaces show it (spec 155): the order
 * the drain admits in (held features last), with each feature's name and
 * value hint. Read-only.
 */

import type { IFeatureRepository } from '../../../ports/output/repositories/feature-repository.interface.js';
import type { FeatureCapacityService } from '../../features/capacity/feature-capacity.service.js';
import type {
  FeatureValueHint,
  ResolveFeatureValueHintsUseCase,
} from './resolve-feature-value-hints.use-case.js';

export interface FleetControllerQueueEntry {
  featureId: string;
  name: string;
  position: number;
  held: boolean;
  hint: FeatureValueHint;
}

export async function controllerQueue(
  capacity: Pick<FeatureCapacityService, 'snapshot'>,
  features: Pick<IFeatureRepository, 'findById'>,
  hints: Pick<ResolveFeatureValueHintsUseCase, 'execute'>
): Promise<FleetControllerQueueEntry[]> {
  const { queue } = await capacity.snapshot();
  const ids = queue.map((entry) => entry.featureId);
  const [values, found] = await Promise.all([
    hints.execute(ids),
    Promise.all(ids.map((id) => features.findById(id))),
  ]);
  return queue.map((entry, index) => ({
    featureId: entry.featureId,
    name: found[index]?.name ?? entry.featureId,
    position: entry.position,
    held: entry.held === true,
    hint: values.get(entry.featureId) ?? {},
  }));
}
