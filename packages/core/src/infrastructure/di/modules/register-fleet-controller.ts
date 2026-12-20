/**
 * Autonomous fleet controller (spec 155): the controller's repository and the
 * use cases that observe the fleet, decide, enforce and let a person manage
 * it, plus string-token aliases for web server actions (Turbopack cannot
 * resolve `.js`→`.ts` imports inside `@shepai/core`, so the web addresses use
 * cases by name).
 */

import type { DependencyContainer } from 'tsyringe';
import type Database from 'better-sqlite3';

import type { IFleetControlRepository } from '../../../application/ports/output/repositories/fleet-control-repository.interface.js';
import { SQLiteFleetControlRepository } from '../../repositories/sqlite-fleet-control.repository.js';

import { FleetAdmissionPolicy } from '../../../application/use-cases/features/capacity/fleet-admission-policy.js';
import { ResolveFeatureValueHintsUseCase } from '../../../application/use-cases/fleet/controller/resolve-feature-value-hints.use-case.js';
import { ObserveFleetForControlUseCase } from '../../../application/use-cases/fleet/controller/observe-fleet-for-control.use-case.js';
import { ApplyFleetControlDecisionUseCase } from '../../../application/use-cases/fleet/controller/apply-fleet-control-decision.use-case.js';
import { RunFleetControllerUseCase } from '../../../application/use-cases/fleet/controller/run-fleet-controller.use-case.js';
import { ManageFleetControllerUseCase } from '../../../application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';

export function registerFleetController(container: DependencyContainer): void {
  container.register<IFleetControlRepository>('IFleetControlRepository', {
    useFactory: (c) => new SQLiteFleetControlRepository(c.resolve<Database.Database>('Database')),
  });

  container.registerSingleton(FleetAdmissionPolicy);
  container.registerSingleton(ResolveFeatureValueHintsUseCase);
  container.registerSingleton(ObserveFleetForControlUseCase);
  container.registerSingleton(ApplyFleetControlDecisionUseCase);
  container.registerSingleton(RunFleetControllerUseCase);
  container.registerSingleton(ManageFleetControllerUseCase);

  container.register('RunFleetControllerUseCase', {
    useFactory: (c) => c.resolve(RunFleetControllerUseCase),
  });
  container.register('ManageFleetControllerUseCase', {
    useFactory: (c) => c.resolve(ManageFleetControllerUseCase),
  });
}
