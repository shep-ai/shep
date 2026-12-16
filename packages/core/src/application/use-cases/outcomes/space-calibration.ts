/**
 * Space calibration (spec 153): one place that turns a space's shipped
 * outcomes into the estimate calibration its board applies, so the outcomes
 * panel, the board, an opportunity's detail and autopilot can never report
 * different numbers for the same space.
 *
 * Calibration is read-time only: nothing here writes an opportunity.
 */

import type {
  Opportunity,
  OpportunityOutcome,
  OpportunityWeights,
  Settings,
} from '../../../domain/generated/output.js';
import { calibrate, type OutcomeCalibration } from '../../../domain/shared/outcomes.js';
import {
  NO_CALIBRATION,
  estimateCalibration,
  type EstimateCalibration,
} from '../../../domain/shared/estimate-calibration.js';
import type { IOpportunityRepository } from '../../ports/output/repositories/opportunity-repository.interface.js';
import type { IOutcomeRepository } from '../../ports/output/repositories/outcome-repository.interface.js';

/** A shipped opportunity and its outcome. */
export interface OutcomePair {
  outcome: OpportunityOutcome;
  opportunity: Opportunity;
}

export interface SpaceCalibration {
  calibration: OutcomeCalibration;
  estimate: EstimateCalibration;
}

/** Calibration of already-loaded outcome pairs. */
export function calibrationOf(pairs: readonly OutcomePair[]): SpaceCalibration {
  const calibration = calibrate(
    pairs.map(({ outcome, opportunity }) => ({
      estimatedHours: opportunity.reviewHours,
      outcome,
      ...(opportunity.source ? { source: opportunity.source } : {}),
    }))
  );
  return { calibration, estimate: estimateCalibration(calibration) };
}

/** Loads a space's outcomes with their opportunities and calibrates them. */
export async function loadSpaceCalibration(
  outcomes: IOutcomeRepository,
  opportunities: IOpportunityRepository,
  spaceId: string
): Promise<SpaceCalibration & { pairs: OutcomePair[] }> {
  const pairs: OutcomePair[] = [];
  for (const outcome of await outcomes.list({ spaceId })) {
    const opportunity = await opportunities.findById(outcome.opportunityId);
    if (opportunity) pairs.push({ outcome, opportunity });
  }
  return { ...calibrationOf(pairs), pairs };
}

/** Outcomes must be on, and the space must not have switched calibration off. */
export function calibrationApplies(
  settings: Pick<Settings, 'featureFlags'> | null,
  weights: Pick<OpportunityWeights, 'calibrateEstimates'>
): boolean {
  return settings?.featureFlags?.outcomes === true && weights.calibrateEstimates !== false;
}

/** The estimate calibration a space's scores use right now. */
export async function spaceEstimate(
  outcomes: IOutcomeRepository,
  opportunities: IOpportunityRepository,
  settings: Pick<Settings, 'featureFlags'> | null,
  weights: OpportunityWeights
): Promise<EstimateCalibration> {
  if (!calibrationApplies(settings, weights)) return NO_CALIBRATION;
  return (await loadSpaceCalibration(outcomes, opportunities, weights.spaceId)).estimate;
}
