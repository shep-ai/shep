/**
 * Manage Fleet Controller (spec 155)
 *
 * The person's side of the controller, shared by the CLI, web and TUI: read
 * the controller's state, choose its mode and bounds, apply an Advisory
 * proposal, lift a hold, clear the plan. The user always wins: lifting a hold,
 * clearing the plan or switching mode marks the affected decision Overridden.
 *
 * Changes are refused while the fleetController flag is off; the view is not.
 */

import { injectable, inject } from 'tsyringe';
import {
  FleetControlDecisionKind,
  FleetControlDecisionStatus,
  FleetControllerAction,
  FleetControllerMode,
  type FleetAdmissionHold,
  type FleetControlDecision,
  type FleetControllerPolicy,
} from '../../../../domain/generated/output.js';
import type { ISettingsRepository } from '../../../ports/output/repositories/settings.repository.interface.js';
import type { IFleetControlRepository } from '../../../ports/output/repositories/fleet-control-repository.interface.js';
import {
  FLEET_CONTROLLER_BOUND_KEYS,
  resolveFleetControllerPolicy,
  validateFleetControllerBounds,
  type FleetControllerBounds,
} from '../../../../domain/shared/fleet-control-bounds.js';
import type { IFeatureRepository } from '../../../ports/output/repositories/feature-repository.interface.js';
import { AdmitQueuedFeaturesUseCase } from '../../features/capacity/admit-queued-features.use-case.js';
import { FeatureCapacityService } from '../../features/capacity/feature-capacity.service.js';
import { ResolveFeatureValueHintsUseCase } from './resolve-feature-value-hints.use-case.js';
import {
  fleetControllerActions,
  type FleetControllerActionItem,
} from './fleet-controller-actions.js';
import { controllerQueue, type FleetControllerQueueEntry } from './fleet-controller-queue.js';
import { ObserveFleetForControlUseCase } from './observe-fleet-for-control.use-case.js';
import { ApplyFleetControlDecisionUseCase } from './apply-fleet-control-decision.use-case.js';
import { byIdOrPrefix, stillValid } from './fleet-control-decisions.js';

/** Decisions the view lists. */
export const RECENT_DECISION_LIMIT = 20;

const MISSING_TARGET = 'This action needs the id of the proposal or hold it acts on.';

export const FLEET_CONTROLLER_OFF_MESSAGE =
  'The fleet controller is off. Turn on the fleetController feature flag first.';

export interface FleetControllerView {
  enabled: boolean;
  policy: FleetControllerPolicy;
  /** The admission plan the drain follows right now. */
  activePlan?: FleetControlDecision;
  activeHolds: FleetAdmissionHold[];
  /** Advisory decisions waiting for a person, newest first. */
  proposals: FleetControlDecision[];
  recentDecisions: FleetControlDecision[];
  /** The queue in the order the drain admits it, held features last. */
  queue: FleetControllerQueueEntry[];
  /** What a person can do now; every surface offers exactly these. */
  actions: FleetControllerActionItem[];
}

export type { FleetControllerQueueEntry };

export type FleetControllerActionResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; message: string };

export interface FleetControllerPolicyChange {
  mode?: FleetControllerMode;
  bounds?: Partial<FleetControllerBounds>;
}

const OPEN = (decision: FleetControlDecision, now: Date) =>
  !decision.expiresAt || new Date(decision.expiresAt) > now;

@injectable()
export class ManageFleetControllerUseCase {
  constructor(
    @inject('ISettingsRepository') private readonly settings: ISettingsRepository,
    @inject('IFleetControlRepository') private readonly control: IFleetControlRepository,
    @inject(ObserveFleetForControlUseCase) private readonly observe: ObserveFleetForControlUseCase,
    @inject(ApplyFleetControlDecisionUseCase)
    private readonly apply: ApplyFleetControlDecisionUseCase,
    @inject(AdmitQueuedFeaturesUseCase) private readonly admit: AdmitQueuedFeaturesUseCase,
    @inject(FeatureCapacityService) private readonly capacity: FeatureCapacityService,
    @inject('IFeatureRepository') private readonly features: IFeatureRepository,
    @inject(ResolveFeatureValueHintsUseCase)
    private readonly hints: ResolveFeatureValueHintsUseCase
  ) {}

  async get(now: Date = new Date()): Promise<FleetControllerView> {
    const [enabled, policy, activeHolds, proposals, recentDecisions] = await Promise.all([
      this.enabled(),
      this.policy(now),
      this.control.listActiveHolds(now),
      this.control.listDecisions({ statuses: [FleetControlDecisionStatus.Proposed] }),
      this.control.listDecisions({ limit: RECENT_DECISION_LIMIT }),
    ]);
    const activePlan = await this.activePlan(now);
    const open = proposals.filter((p) => OPEN(p, now));
    const openIds = new Set(open.map((p) => p.id));
    const view = {
      enabled,
      policy,
      ...(activePlan && { activePlan }),
      activeHolds,
      proposals: open,
      // Open proposals are already listed above; recent holds everything else.
      recentDecisions: recentDecisions.filter((d) => !openIds.has(d.id)),
    };
    return {
      ...view,
      queue: await controllerQueue(this.capacity, this.features, this.hints),
      actions: fleetControllerActions(view),
    };
  }

  /**
   * Perform one item of the shared action list — how the web drawer and the
   * TUI act, so a surface never decides which operation an action means.
   */
  async perform(
    item: FleetControllerActionItem,
    now: Date = new Date()
  ): Promise<FleetControllerActionResult> {
    switch (item.action) {
      case FleetControllerAction.SwitchToAdvisory:
        return this.setPolicy({ mode: FleetControllerMode.Advisory }, now);
      case FleetControllerAction.SwitchToAutonomous:
        return this.setPolicy({ mode: FleetControllerMode.Autonomous }, now);
      case FleetControllerAction.ClearPlan:
        return this.clearPlan(now);
      case FleetControllerAction.ApplyProposal:
        return item.targetId
          ? this.applyProposal(item.targetId, now)
          : { ok: false, message: MISSING_TARGET };
      case FleetControllerAction.LiftHold:
        return item.targetId
          ? this.liftHold(item.targetId, now)
          : { ok: false, message: MISSING_TARGET };
    }
  }

  /** Decisions, newest first. */
  async listDecisions(limit: number = RECENT_DECISION_LIMIT): Promise<FleetControlDecision[]> {
    return this.control.listDecisions({ limit });
  }

  async setPolicy(
    change: FleetControllerPolicyChange,
    now: Date = new Date()
  ): Promise<FleetControllerActionResult<{ policy: FleetControllerPolicy }>> {
    if (!(await this.enabled())) return { ok: false, message: FLEET_CONTROLLER_OFF_MESSAGE };
    const current = await this.policy(now);
    const bounds: FleetControllerBounds = Object.fromEntries(
      FLEET_CONTROLLER_BOUND_KEYS.map((key) => [key, change.bounds?.[key] ?? current[key]])
    ) as FleetControllerBounds;
    const violations = validateFleetControllerBounds(bounds);
    if (violations.length > 0) {
      return {
        ok: false,
        message: violations
          .map((v) => `${v.field} must be a whole number from ${v.range.min} to ${v.range.max}`)
          .join('; '),
      };
    }
    const policy: FleetControllerPolicy = {
      ...current,
      ...bounds,
      mode: change.mode ?? current.mode,
      createdAt: current.createdAt.getTime() === 0 ? now : current.createdAt,
      updatedAt: now,
    };
    await this.control.savePolicy(policy);
    if (policy.mode !== current.mode) {
      // Work decided under the old mode no longer stands.
      const plan = await this.activePlan(now);
      if (plan) await this.override(plan, now);
      for (const proposal of await this.control.listDecisions({
        statuses: [FleetControlDecisionStatus.Proposed],
      })) {
        await this.override(proposal, now);
      }
    }
    return { ok: true, policy };
  }

  async applyProposal(
    decisionId: string,
    now: Date = new Date()
  ): Promise<FleetControllerActionResult<{ decision: FleetControlDecision }>> {
    if (!(await this.enabled())) return { ok: false, message: FLEET_CONTROLLER_OFF_MESSAGE };
    const proposals = await this.control.listDecisions({
      statuses: [FleetControlDecisionStatus.Proposed],
    });
    const decision = byIdOrPrefix(
      proposals.filter((p) => OPEN(p, now)),
      decisionId
    );
    if (!decision) {
      return { ok: false, message: `No open proposal "${decisionId}".` };
    }
    const evidence = await this.observe.execute(now);
    if (!stillValid(decision, evidence)) {
      await this.control.updateDecision({
        ...decision,
        status: FleetControlDecisionStatus.Stale,
        updatedAt: now,
      });
      return {
        ok: false,
        message: 'The fleet changed since this was proposed; it was not applied.',
      };
    }
    const applied = await this.apply.execute({
      decision,
      policy: evidence.policy,
      now,
      persisted: true,
    });
    await this.drain();
    return applied.status === FleetControlDecisionStatus.Applied
      ? { ok: true, decision: applied }
      : { ok: false, message: `The proposal could not be applied (${applied.failureReason}).` };
  }

  async liftHold(
    holdId: string,
    now: Date = new Date()
  ): Promise<FleetControllerActionResult<{ hold: FleetAdmissionHold }>> {
    if (!(await this.enabled())) return { ok: false, message: FLEET_CONTROLLER_OFF_MESSAGE };
    const hold = byIdOrPrefix(await this.control.listActiveHolds(now), holdId);
    if (!hold) {
      return { ok: false, message: `No active hold "${holdId}".` };
    }
    const lifted = { ...hold, liftedAt: now, updatedAt: now };
    await this.control.updateHold(lifted);
    const decision = await this.control.findDecision(hold.decisionId);
    if (decision) await this.override(decision, now);
    await this.drain();
    return { ok: true, hold: lifted };
  }

  async clearPlan(
    now: Date = new Date()
  ): Promise<FleetControllerActionResult<{ decision: FleetControlDecision }>> {
    if (!(await this.enabled())) return { ok: false, message: FLEET_CONTROLLER_OFF_MESSAGE };
    const plan = await this.activePlan(now);
    if (!plan) return { ok: false, message: 'There is no active admission plan.' };
    const overridden = await this.override(plan, now);
    await this.drain();
    return { ok: true, decision: overridden };
  }

  private async enabled(): Promise<boolean> {
    return (await this.settings.load())?.featureFlags?.fleetController === true;
  }

  private async policy(now: Date): Promise<FleetControllerPolicy> {
    return resolveFleetControllerPolicy(await this.control.getPolicy(), now);
  }

  private async activePlan(now: Date): Promise<FleetControlDecision | undefined> {
    const plans = await this.control.listDecisions({
      kinds: [FleetControlDecisionKind.AdmissionOrder],
      statuses: [FleetControlDecisionStatus.Applied],
    });
    return plans.find((plan) => OPEN(plan, now));
  }

  private async override(decision: FleetControlDecision, now: Date): Promise<FleetControlDecision> {
    const overridden = {
      ...decision,
      status: FleetControlDecisionStatus.Overridden,
      overriddenAt: now,
      updatedAt: now,
    };
    await this.control.updateDecision(overridden);
    return overridden;
  }

  /** A released hold or cleared plan takes effect now, not at the next event. */
  private async drain(): Promise<void> {
    try {
      await this.admit.execute();
    } catch {
      // The next lifecycle event or sweep drains again.
    }
  }
}
