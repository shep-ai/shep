/**
 * Outcomes (spec 130): the outcome use cases, plus string-token aliases for
 * web server actions and the daemon. The outcome repository is registered by
 * registerOpportunities, whose board calibrates from it (spec 153).
 */

import type { DependencyContainer } from 'tsyringe';

import { TrackOutcomesUseCase } from '../../../application/use-cases/outcomes/track-outcomes.use-case.js';
import { ManageOutcomesUseCase } from '../../../application/use-cases/outcomes/manage-outcomes.use-case.js';

export function registerOutcomes(container: DependencyContainer): void {
  container.registerSingleton(TrackOutcomesUseCase);
  container.registerSingleton(ManageOutcomesUseCase);

  container.register('TrackOutcomesUseCase', {
    useFactory: (c) => c.resolve(TrackOutcomesUseCase),
  });
  container.register('ManageOutcomesUseCase', {
    useFactory: (c) => c.resolve(ManageOutcomesUseCase),
  });
}
