/**
 * FleetAdmissionPolicy (spec 155)
 *
 * The one change the fleet controller makes on the admission hot path: the
 * order the capacity drain walks the queue in. With the fleetController flag
 * off it returns the queue exactly as given (arrival order) and reads nothing
 * else. With it on, it applies the active admission plan and holds through the
 * pure `orderAdmission` rules — bounded shift, starvation guard, held scopes
 * left queued. Any failure reading the controller's records falls back to
 * arrival order; admission never stops because the controller could not be read.
 */

import { injectable, inject } from 'tsyringe';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  type Feature,
} from '../../../../domain/generated/output.js';
import type { ISettingsRepository } from '../../../ports/output/repositories/settings.repository.interface.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import type { IAgentRunRepository } from '../../../ports/output/agents/agent-run-repository.interface.js';
import { orderAdmission } from '../../../../domain/shared/fleet-admission-order.js';
import { resolveFleetControllerPolicy } from '../../../../domain/shared/fleet-control-bounds.js';

export interface FeatureAdmissionOrder {
  /** Features the drain may admit, in order. */
  order: Feature[];
  /** Features a hold keeps queued, in arrival order. */
  held: Feature[];
}

/** How the drain orders the queue. */
export interface AdmissionOrdering {
  order(queued: Feature[], now?: Date): Promise<FeatureAdmissionOrder>;
}

/** Arrival order: what the drain does with the controller off. */
export const FIFO_ADMISSION: AdmissionOrdering = {
  order: async (queued) => ({ order: queued, held: [] }),
};

@injectable()
export class FleetAdmissionPolicy implements AdmissionOrdering {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFleetControlRepository') private readonly control: IFleetControlRepository,
    @inject('IAgentRunRepository') private readonly runs: IAgentRunRepository
  ) {}

  async order(queued: Feature[], now: Date = new Date()): Promise<FeatureAdmissionOrder> {
    if (queued.length === 0) return { order: queued, held: [] };
    const settings = await this.settings.load();
    if (settings?.featureFlags?.fleetController !== true) return FIFO_ADMISSION.order(queued);
    try {
      return await this.controlled(queued, now);
    } catch {
      return FIFO_ADMISSION.order(queued);
    }
  }

  private async controlled(queued: Feature[], now: Date): Promise<FeatureAdmissionOrder> {
    const [stored, holds, plans] = await Promise.all([
      this.control.getPolicy(),
      this.control.listActiveHolds(now),
      this.control.listDecisions({
        kinds: [FleetControlDecisionKind.AdmissionOrder],
        statuses: [FleetControlDecisionStatus.Applied],
      }),
    ]);
    const plan = plans.find((p) => p.expiresAt !== undefined && new Date(p.expiresAt) > now);
    if (!plan && holds.length === 0) return FIFO_ADMISSION.order(queued);

    const runIds = queued.map((f) => f.agentRunId).filter((id): id is string => !!id);
    const agentByRun = new Map(
      (runIds.length > 0 ? await this.runs.findByIds(runIds) : []).map((run) => [
        run.id,
        run.agentType,
      ])
    );
    const byId = new Map(queued.map((feature) => [feature.id, feature]));
    const result = orderAdmission({
      queued: queued.map((feature) => {
        const agentType = feature.agentRunId ? agentByRun.get(feature.agentRunId) : undefined;
        return {
          id: feature.id,
          queuedAt: new Date(feature.queuedAt ?? now),
          repositoryPath: feature.repositoryPath,
          ...(agentType !== undefined && { agentType }),
        };
      }),
      ...(plan?.admissionOrder && { plan: plan.admissionOrder }),
      holds,
      bounds: resolveFleetControllerPolicy(stored, now),
      now,
    });
    return {
      order: result.order.map((id) => byId.get(id)!),
      held: result.held.map((id) => byId.get(id)!),
    };
  }
}
