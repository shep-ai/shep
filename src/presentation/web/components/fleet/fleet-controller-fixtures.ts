/** Story and test fixtures for the fleet controller components (spec 155). */

import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerAction,
  FleetControllerMode,
  FleetHoldScope,
} from '@shepai/core/domain/generated/output';
import type { FleetControllerSnapshot } from './fleet-controller-types';

const AT = '2026-12-16T12:00:00.000Z';
const LATER = '2026-12-16T12:45:00.000Z';
const EARLIER = '2026-12-16T11:20:00.000Z';

export const ADVISORY_WITH_PROPOSALS: FleetControllerSnapshot = {
  mode: FleetControllerMode.Advisory,
  queue: [
    {
      featureId: 'f-login',
      name: 'Fix login redirect',
      position: 1,
      held: false,
      priority: 'Urgent',
      score: 4.25,
    },
    { featureId: 'f-charts', name: 'Add usage charts', position: 2, held: false },
  ],
  holds: [],
  proposals: [
    {
      id: 'prop-1',
      kind: FleetControlDecisionKind.AdmissionOrder,
      status: FleetControlDecisionStatus.Proposed,
      rationale: 'The urgent login fix should start before the charts.',
      createdAt: AT,
    },
  ],
  // Open proposals are listed only under proposals (ManageFleetControllerUseCase.get).
  recent: [
    {
      id: 'dec-retry',
      kind: FleetControlDecisionKind.Retry,
      status: FleetControlDecisionStatus.Rejected,
      rationale: 'Retry the crashed export run; its last failure was a network timeout.',
      createdAt: EARLIER,
    },
  ],
  actions: [
    { action: FleetControllerAction.SwitchToAutonomous },
    { action: FleetControllerAction.ApplyProposal, targetId: 'prop-1' },
  ],
};

export const AUTONOMOUS_WITH_HOLDS: FleetControllerSnapshot = {
  mode: FleetControllerMode.Autonomous,
  queue: [
    { featureId: 'f-charts', name: 'Add usage charts', position: 1, held: false },
    { featureId: 'f-codex', name: 'Refactor billing', position: 2, held: true },
  ],
  holds: [
    {
      id: 'hold-1',
      scope: FleetHoldScope.AgentType,
      target: 'codex-cli',
      reason: '3 of the last 4 codex-cli runs failed.',
      expiresAt: LATER,
    },
  ],
  proposals: [],
  recent: [
    {
      id: 'dec-hold',
      kind: FleetControlDecisionKind.Hold,
      status: FleetControlDecisionStatus.Applied,
      rationale: '3 of the last 4 codex-cli runs failed.',
      createdAt: AT,
    },
  ],
  activePlanId: 'dec-plan',
  actions: [
    { action: FleetControllerAction.SwitchToAdvisory },
    { action: FleetControllerAction.LiftHold, targetId: 'hold-1' },
    { action: FleetControllerAction.ClearPlan, targetId: 'dec-plan' },
  ],
};
