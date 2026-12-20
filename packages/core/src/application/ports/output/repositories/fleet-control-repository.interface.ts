/**
 * Fleet Control Repository Interface (spec 155)
 *
 * Output port for the autonomous fleet controller's policy (one row), the
 * decisions it records and the admission holds it places.
 */

import type {
  FleetAdmissionHold,
  FleetControlDecision,
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerPolicy,
} from '../../../../domain/generated/output.js';

export interface FleetControlDecisionFilter {
  statuses?: readonly FleetControlDecisionStatus[];
  kinds?: readonly FleetControlDecisionKind[];
  /** Only decisions created at or after this moment. */
  since?: Date;
  /** Newest first; at most this many. */
  limit?: number;
}

export interface IFleetControlRepository {
  /** The stored policy, or null when none was ever saved (callers apply the defaults). */
  getPolicy(): Promise<FleetControllerPolicy | null>;

  /** Insert or replace the single policy row. */
  savePolicy(policy: FleetControllerPolicy): Promise<void>;

  createDecision(decision: FleetControlDecision): Promise<void>;

  updateDecision(decision: FleetControlDecision): Promise<void>;

  findDecision(id: string): Promise<FleetControlDecision | null>;

  /** Decisions, newest first. */
  listDecisions(filter?: FleetControlDecisionFilter): Promise<FleetControlDecision[]>;

  createHold(hold: FleetAdmissionHold): Promise<void>;

  updateHold(hold: FleetAdmissionHold): Promise<void>;

  findHold(id: string): Promise<FleetAdmissionHold | null>;

  /** Holds neither lifted nor expired at `now`, oldest first. */
  listActiveHolds(now: Date): Promise<FleetAdmissionHold[]>;

  /** Holds a person lifted at or after `since`, newest lift first. */
  listLiftedHolds(since: Date): Promise<FleetAdmissionHold[]>;
}
