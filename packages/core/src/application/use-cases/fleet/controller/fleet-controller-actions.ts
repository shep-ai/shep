/**
 * The actions a person can take on the fleet controller right now (spec 155).
 * One answer for every surface — the CLI, the web drawer and the TUI console
 * render exactly this list, so they can never offer different actions.
 */

import { FleetControllerAction, FleetControllerMode } from '../../../../domain/generated/output.js';
import type { FleetControllerView } from './manage-fleet-controller.use-case.js';

export interface FleetControllerActionItem {
  action: FleetControllerAction;
  /** The proposal, hold or plan the action acts on. */
  targetId?: string;
}

export function fleetControllerActions(
  view: Pick<FleetControllerView, 'enabled' | 'policy' | 'proposals' | 'activeHolds' | 'activePlan'>
): FleetControllerActionItem[] {
  if (!view.enabled) return [];
  return [
    {
      action:
        view.policy.mode === FleetControllerMode.Advisory
          ? FleetControllerAction.SwitchToAutonomous
          : FleetControllerAction.SwitchToAdvisory,
    },
    ...view.proposals.map((p) => ({ action: FleetControllerAction.ApplyProposal, targetId: p.id })),
    ...view.activeHolds.map((h) => ({ action: FleetControllerAction.LiftHold, targetId: h.id })),
    ...(view.activePlan
      ? [{ action: FleetControllerAction.ClearPlan, targetId: view.activePlan.id }]
      : []),
  ];
}
