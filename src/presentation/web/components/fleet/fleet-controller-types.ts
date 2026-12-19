/**
 * Shapes the fleet controller's web surfaces share (spec 155), serialisable
 * across the server/client boundary: dates are ISO strings, and the actions a
 * person may take are decided in core (`fleetControllerActions`), never in a
 * component.
 */

import type {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerMode,
  FleetHoldScope,
} from '@shepai/core/domain/generated/output';
import type { FleetControllerView } from '@shepai/core/application/use-cases/fleet/controller/manage-fleet-controller.use-case';
import type { FleetControllerActionItem } from '@shepai/core/application/use-cases/fleet/controller/fleet-controller-actions';

export interface ControllerQueueRow {
  featureId: string;
  name: string;
  position: number;
  held: boolean;
  priority?: string;
  score?: number;
}

export interface ControllerHoldRow {
  id: string;
  scope: FleetHoldScope;
  /** The agent type or repository the hold parks. */
  target: string;
  reason: string;
  expiresAt: string;
}

export interface ControllerDecisionRow {
  id: string;
  kind: FleetControlDecisionKind;
  status: FleetControlDecisionStatus;
  rationale: string;
  createdAt: string;
}

export interface FleetControllerSnapshot {
  mode: FleetControllerMode;
  queue: ControllerQueueRow[];
  holds: ControllerHoldRow[];
  proposals: ControllerDecisionRow[];
  recent: ControllerDecisionRow[];
  activePlanId?: string;
  actions: FleetControllerActionItem[];
}

const iso = (value: Date | string) => new Date(value).toISOString();

function decisionRow(d: FleetControllerView['recentDecisions'][number]): ControllerDecisionRow {
  return {
    id: d.id,
    kind: d.kind,
    status: d.status,
    rationale: d.rationale,
    createdAt: iso(d.createdAt),
  };
}

export function toControllerSnapshot(view: FleetControllerView): FleetControllerSnapshot {
  return {
    mode: view.policy.mode,
    queue: view.queue.map((q) => ({
      featureId: q.featureId,
      name: q.name,
      position: q.position,
      held: q.held,
      ...(q.hint.priority && { priority: q.hint.priority }),
      ...(q.hint.opportunityScore !== undefined && { score: q.hint.opportunityScore }),
    })),
    holds: view.activeHolds.map((h) => ({
      id: h.id,
      scope: h.scope,
      target: h.agentType ?? h.repositoryPath ?? '',
      reason: h.reason,
      expiresAt: iso(h.expiresAt),
    })),
    proposals: view.proposals.map(decisionRow),
    recent: view.recentDecisions.map(decisionRow),
    ...(view.activePlan && { activePlanId: view.activePlan.id }),
    actions: view.actions,
  };
}
