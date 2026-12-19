/**
 * In-memory IFleetControlRepository for fleet controller use-case tests
 * (spec 155). Mirrors the SQLite repository's ordering rules: decisions newest
 * first, active holds oldest first, lifted holds newest lift first.
 */

import type {
  FleetAdmissionHold,
  FleetControlDecision,
  FleetControllerPolicy,
} from '@/domain/generated/output.js';
import type {
  FleetControlDecisionFilter,
  IFleetControlRepository,
} from '@/application/ports/output/repositories/fleet-control-repository.interface.js';

const time = (value: Date | string) => new Date(value).getTime();

export class InMemoryFleetControl implements IFleetControlRepository {
  policy: FleetControllerPolicy | null = null;
  readonly decisions = new Map<string, FleetControlDecision>();
  readonly holds = new Map<string, FleetAdmissionHold>();
  /** Counts every read, so a test can prove a path never touched the repository. */
  reads = 0;

  async getPolicy() {
    this.reads++;
    return this.policy;
  }
  async savePolicy(policy: FleetControllerPolicy) {
    this.policy = policy;
  }
  async createDecision(decision: FleetControlDecision) {
    this.decisions.set(decision.id, decision);
  }
  async updateDecision(decision: FleetControlDecision) {
    this.decisions.set(decision.id, decision);
  }
  async findDecision(id: string) {
    this.reads++;
    return this.decisions.get(id) ?? null;
  }
  async listDecisions(filter: FleetControlDecisionFilter = {}) {
    this.reads++;
    const rows = [...this.decisions.values()]
      .filter((d) => !filter.statuses || filter.statuses.includes(d.status))
      .filter((d) => !filter.kinds || filter.kinds.includes(d.kind))
      .filter((d) => !filter.since || time(d.createdAt) >= filter.since.getTime())
      .sort((a, b) => time(b.createdAt) - time(a.createdAt));
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }
  async createHold(hold: FleetAdmissionHold) {
    this.holds.set(hold.id, hold);
  }
  async updateHold(hold: FleetAdmissionHold) {
    this.holds.set(hold.id, hold);
  }
  async findHold(id: string) {
    this.reads++;
    return this.holds.get(id) ?? null;
  }
  async listActiveHolds(now: Date) {
    this.reads++;
    return [...this.holds.values()]
      .filter((h) => h.liftedAt === undefined && time(h.expiresAt) > now.getTime())
      .sort((a, b) => time(a.createdAt) - time(b.createdAt));
  }
  async listLiftedHolds(since: Date) {
    this.reads++;
    return [...this.holds.values()]
      .filter((h) => h.liftedAt !== undefined && time(h.liftedAt) >= since.getTime())
      .sort((a, b) => time(b.liftedAt!) - time(a.liftedAt!));
  }
}
