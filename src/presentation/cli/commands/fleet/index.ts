/**
 * Fleet Command Group
 *
 * shep fleet <status|triage|approve|pause|resume|retry|audits>
 */

import { Command } from 'commander';
import { createStatusCommand } from './status.command.js';
import { createTriageCommand } from './triage.command.js';
import { createApproveCommand } from './approve.command.js';
import { createPauseCommand, createResumeCommand } from './pause.command.js';
import { createRetryCommand } from './retry.command.js';
import { createAuditsCommand } from './audits.command.js';
import { gateByFeatureFlag } from '../feature-flag-gate.js';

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
  // Independent approval audit (spec 154): hidden and refused with its flag off.
  fleet.addCommand(gateByFeatureFlag(createAuditsCommand(), 'approvalAudit'));

  return fleet;
}
