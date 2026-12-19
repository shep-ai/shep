/**
 * Resolve Feature Value Hints (spec 155)
 *
 * What a queued feature is worth, for the fleet controller's admission order:
 * the priority of the work item it came from and the calibrated score of that
 * work item's opportunity (spec 153's board, so the controller ranks with the
 * same numbers every surface shows). A feature reaches a work item only
 * through the investigation that became it (autopilot and the bug loop); any
 * other feature is unscored, which the controller reads as "no preference".
 *
 * Read-only and never throws: a lookup that fails leaves that feature unscored.
 */

import { injectable, inject } from 'tsyringe';
import { OpportunityStatus, type Priority } from '../../../../domain/generated/output.js';
import type { IInvestigationRepository } from '../../../ports/output/repositories/investigation-repository.interface.js';
import type { IWorkItemRepository } from '../../../ports/output/repositories/work-item-repository.interface.js';
import type { IOpportunityRepository } from '../../../ports/output/repositories/opportunity-repository.interface.js';
import { GetOpportunityBoardUseCase } from '../../opportunities/get-opportunity-board.use-case.js';

/** Empty when the feature is unscored. */
export interface FeatureValueHint {
  priority?: Priority;
  /** Calibrated value per review hour from the opportunity board. */
  opportunityScore?: number;
  opportunityTitle?: string;
}

/** Opportunities a queued feature can still be working on. */
const LIVE_OPPORTUNITY_STATUSES = [OpportunityStatus.Accepted, OpportunityStatus.Building];

@injectable()
export class ResolveFeatureValueHintsUseCase {
  constructor(
    @inject('IInvestigationRepository') private readonly investigations: IInvestigationRepository,
    @inject('IWorkItemRepository') private readonly workItems: IWorkItemRepository,
    @inject('IOpportunityRepository') private readonly opportunities: IOpportunityRepository,
    @inject(GetOpportunityBoardUseCase) private readonly board: GetOpportunityBoardUseCase
  ) {}

  async execute(featureIds: readonly string[]): Promise<Map<string, FeatureValueHint>> {
    const hints = new Map<string, FeatureValueHint>();
    const scores = new Map<string, Promise<Map<string, number>>>();
    let live: Promise<Awaited<ReturnType<IOpportunityRepository['list']>>> | undefined;

    for (const featureId of featureIds) {
      try {
        const investigation = await this.investigations.findByFeatureId(featureId);
        if (!investigation) {
          hints.set(featureId, {});
          continue;
        }
        const workItem = await this.workItems.findById(investigation.workItemId);
        live ??= this.opportunities.list({ statuses: LIVE_OPPORTUNITY_STATUSES });
        const opportunity = (await live).find((o) => o.workItemId === investigation.workItemId);
        let score: number | undefined;
        if (opportunity) {
          if (!scores.has(opportunity.spaceId)) {
            scores.set(opportunity.spaceId, this.boardScores(opportunity.spaceId));
          }
          score = (await scores.get(opportunity.spaceId)!).get(opportunity.id);
        }
        hints.set(featureId, {
          ...(workItem && { priority: workItem.priority }),
          ...(score !== undefined && { opportunityScore: score }),
          ...(opportunity && score !== undefined && { opportunityTitle: opportunity.title }),
        });
      } catch {
        hints.set(featureId, {});
      }
    }
    return hints;
  }

  private async boardScores(spaceId: string): Promise<Map<string, number>> {
    const result = await this.board.execute(spaceId);
    if (!result.ok) return new Map();
    return new Map(result.board.ranked.map((scored) => [scored.opportunity.id, scored.score]));
  }
}
