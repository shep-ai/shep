/**
 * Fleet admission order (spec 155).
 *
 * Pure: turns the queue (in arrival order), the controller's plan and its holds
 * into the order the capacity drain admits in. With no plan and no holds the
 * arrival order comes back unchanged. Whatever the plan says:
 *
 *  - a feature that has waited `maxQueueWaitMinutes` is admitted first, in
 *    arrival order — no plan can starve it;
 *  - no feature ends more than `maxPositionShift` places behind its arrival
 *    position among the features that may be admitted;
 *  - a feature in an active hold scope is left out (it stays queued and keeps
 *    its place) and reported as held.
 *
 * Relative imports inside `domain/` carry no file extension (see LESSONS).
 */

import { FleetHoldScope } from '../generated/output';
import type { AgentType } from '../generated/output';
import {
  sameHoldScope,
  type FleetControllerBounds,
  type HoldScopeKey,
} from './fleet-control-bounds';

const MS_PER_MINUTE = 60_000;

/** A queued feature, as the drain sees it. */
export interface AdmissionCandidate {
  id: string;
  queuedAt: Date;
  agentType?: AgentType;
  repositoryPath: string;
}

/** A hold as the order needs it. */
export interface AdmissionHold extends HoldScopeKey {
  expiresAt: Date;
  liftedAt?: Date;
}

export interface OrderAdmissionInput {
  /** Queued features in arrival order. */
  queued: readonly AdmissionCandidate[];
  /** The controller's preferred order; ids no longer queued are ignored. */
  plan?: readonly string[];
  holds: readonly AdmissionHold[];
  bounds: Pick<FleetControllerBounds, 'maxPositionShift' | 'maxQueueWaitMinutes'>;
  now: Date;
}

export interface AdmissionOrder {
  /** Feature ids the drain may admit, in order. */
  order: string[];
  /** Feature ids left queued because a hold covers them, in arrival order. */
  held: string[];
}

export function isHoldActive(hold: AdmissionHold, now: Date): boolean {
  return hold.liftedAt === undefined && hold.expiresAt > now;
}

function holdCovers(hold: AdmissionHold, feature: AdmissionCandidate): boolean {
  const key: HoldScopeKey =
    hold.scope === FleetHoldScope.AgentType
      ? {
          scope: hold.scope,
          ...(feature.agentType !== undefined && { agentType: feature.agentType }),
        }
      : { scope: hold.scope, repositoryPath: feature.repositoryPath };
  return sameHoldScope(hold, key);
}

export function orderAdmission(input: OrderAdmissionInput): AdmissionOrder {
  const active = input.holds.filter((hold) => isHoldActive(hold, input.now));
  const held: string[] = [];
  const eligible: AdmissionCandidate[] = [];
  for (const feature of input.queued) {
    if (active.some((hold) => holdCovers(hold, feature))) held.push(feature.id);
    else eligible.push(feature);
  }

  const waitLimit = input.bounds.maxQueueWaitMinutes * MS_PER_MINUTE;
  const overdue = (feature: AdmissionCandidate) =>
    input.now.getTime() - feature.queuedAt.getTime() >= waitLimit;

  const rank = new Map<string, number>();
  (input.plan ?? []).forEach((id, index) => {
    if (!rank.has(id)) rank.set(id, index);
  });
  const desired = (index: number): number => {
    const feature = eligible[index];
    // Overdue first, then planned in plan order, then the rest in arrival order.
    if (overdue(feature)) return -eligible.length + index;
    return rank.get(feature.id) ?? eligible.length + index;
  };

  // Earliest-deadline placement: a feature whose arrival position plus the
  // allowed shift has come due is placed before any preference is followed.
  const placed = new Set<number>();
  const order: string[] = [];
  for (let position = 0; position < eligible.length; position++) {
    let pick = -1;
    for (let index = 0; index < eligible.length; index++) {
      if (placed.has(index)) continue;
      if (index + input.bounds.maxPositionShift <= position) {
        pick = index;
        break;
      }
    }
    if (pick === -1) {
      for (let index = 0; index < eligible.length; index++) {
        if (placed.has(index)) continue;
        if (pick === -1 || desired(index) < desired(pick)) pick = index;
      }
    }
    placed.add(pick);
    order.push(eligible[pick].id);
  }

  return { order, held };
}
