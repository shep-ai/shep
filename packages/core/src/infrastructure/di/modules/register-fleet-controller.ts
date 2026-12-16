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

export function registerFleetController(container: DependencyContainer): void {
  container.register<IFleetControlRepository>('IFleetControlRepository', {
    useFactory: (c) => new SQLiteFleetControlRepository(c.resolve<Database.Database>('Database')),
  });
}
