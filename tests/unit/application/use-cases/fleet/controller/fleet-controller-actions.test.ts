import { describe, it, expect } from 'vitest';
import {
  AgentType,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerAction,
  FleetControllerMode,
  FleetHoldScope,
  type FleetControlDecision,
} from '@/domain/generated/output.js';
import { fleetControllerActions } from '@/application/use-cases/fleet/controller/fleet-controller-actions.js';
import { resolveFleetControllerPolicy } from '@/domain/shared/fleet-control-bounds.js';
import type { FleetControllerView } from '@/application/use-cases/fleet/controller/manage-fleet-controller.use-case.js';

const T = new Date('2026-12-16T12:00:00Z');
const decision = (id: string): FleetControlDecision => ({
  id,
  kind: FleetControlDecisionKind.AdmissionOrder,
  batchId: 'b',
  status: FleetControlDecisionStatus.Proposed,
  mode: FleetControllerMode.Advisory,
  rationale: 'r',
  evidenceFingerprint: 'fp',
  createdAt: T,
  updatedAt: T,
});

function view(overrides: Partial<FleetControllerView> = {}): FleetControllerView {
  return {
    enabled: true,
    policy: resolveFleetControllerPolicy(null),
    activeHolds: [],
    proposals: [],
    recentDecisions: [],
    queue: [],
    actions: [],
    ...overrides,
  };
}

describe('fleetControllerActions', () => {
  it('offers nothing while the controller is off', () => {
    expect(fleetControllerActions(view({ enabled: false, proposals: [decision('p')] }))).toEqual(
      []
    );
  });

  it('offers the other mode', () => {
    expect(fleetControllerActions(view())).toEqual([
      { action: FleetControllerAction.SwitchToAutonomous },
    ]);
    expect(
      fleetControllerActions(
        view({
          policy: { ...resolveFleetControllerPolicy(null), mode: FleetControllerMode.Autonomous },
        })
      )
    ).toEqual([{ action: FleetControllerAction.SwitchToAdvisory }]);
  });

  it('offers apply per proposal, lift per hold and clear for an active plan', () => {
    const actions = fleetControllerActions(
      view({
        proposals: [decision('p1'), decision('p2')],
        activeHolds: [
          {
            id: 'h1',
            scope: FleetHoldScope.AgentType,
            agentType: AgentType.CodexCli,
            reason: 'r',
            decisionId: 'd',
            expiresAt: T,
            createdAt: T,
            updatedAt: T,
          },
        ],
        activePlan: { ...decision('plan'), status: FleetControlDecisionStatus.Applied },
      })
    );
    expect(actions).toEqual([
      { action: FleetControllerAction.SwitchToAutonomous },
      { action: FleetControllerAction.ApplyProposal, targetId: 'p1' },
      { action: FleetControllerAction.ApplyProposal, targetId: 'p2' },
      { action: FleetControllerAction.LiftHold, targetId: 'h1' },
      { action: FleetControllerAction.ClearPlan, targetId: 'plan' },
    ]);
  });
});
