/**
 * Fleet Command Group
 *
 * shep fleet <status|triage|approve|pause|resume|retry|audits|controller>
 */

import { Command } from 'commander';
import { createStatusCommand } from './status.command.js';
import { createTriageCommand } from './triage.command.js';
import { createApproveCommand } from './approve.command.js';
import { createPauseCommand, createResumeCommand } from './pause.command.js';
import { createRetryCommand } from './retry.command.js';
import { createAuditsCommand } from './audits.command.js';
import { createControllerCommand } from './controller.command.js';

/** Name of the flag-gated `shep fleet audits` subcommand (spec 154). */
export const FLEET_AUDITS_COMMAND = 'audits';

/** Name of the flag-gated `shep fleet controller` subcommand (spec 155). */
export const FLEET_CONTROLLER_COMMAND = 'controller';

export function createFleetCommand(): Command {
  const fleet = new Command('fleet').description(
    'Manage and monitor fleets of parallel agents at scale'
  );

  fleet.addCommand(createStatusCommand());
  fleet.addCommand(createTriageCommand());
  fleet.addCommand(createApproveCommand());
  fleet.addCommand(createPauseCommand());
  fleet.addCommand(createResumeCommand());
  fleet.addCommand(createRetryCommand());
  // Independent approval audit (spec 154). The program gates it on its flag
  // where every command group is gated (cli/index.ts).
  fleet.addCommand(createAuditsCommand());
  // Autonomous fleet controller (spec 155), gated on its flag in cli/index.ts.
  fleet.addCommand(createControllerCommand());

  return fleet;
}
