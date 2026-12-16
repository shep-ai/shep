import 'reflect-metadata';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  OpportunitySource,
  OpportunityStatus,
  OutcomeVerdict,
  type Opportunity,
  type OpportunityOutcome,
  type Settings,
} from '@/domain/generated/output.js';
import {
  calibrationApplies,
  calibrationOf,
  loadSpaceCalibration,
} from '@/application/use-cases/outcomes/space-calibration.js';
import { InMemoryOpportunities } from '../../../../helpers/opportunity-repositories.mock.js';
import { InMemoryOutcomes } from '../../../../helpers/outcome-repositories.mock.js';

const T = new Date('2026-10-05T10:00:00Z');

function bet(id: string, reviewHours: number, source?: OpportunitySource): Opportunity {
  return {
    id,
    spaceId: 'space-acme',
    title: id,
    status: OpportunityStatus.Shipped,
    reviewHours,
    confidence: 1,
    strategic: false,
    ...(source ? { source } : {}),
    createdAt: T,
    updatedAt: T,
  };
}

function outcomeOf(opportunity: Opportunity, actualReviewHours?: number): OpportunityOutcome {
  return {
    id: `out-${opportunity.id}`,
    opportunityId: opportunity.id,
    spaceId: opportunity.spaceId,
    shippedAt: T,
    reviewAt: T,
    verdict: OutcomeVerdict.Solved,
    ...(actualReviewHours === undefined ? {} : { actualReviewHours }),
    createdAt: T,
    updatedAt: T,
  };
}

describe('space calibration (spec 153)', () => {
  let opportunities: InMemoryOpportunities;
  let outcomes: InMemoryOutcomes;

  beforeEach(async () => {
    opportunities = new InMemoryOpportunities();
    outcomes = new InMemoryOutcomes();
    for (let i = 0; i < 5; i += 1) {
      const opportunity = bet(`o${i}`, 2, i % 2 ? OpportunitySource.Discovery : undefined);
      await opportunities.create(opportunity);
      await outcomes.create(outcomeOf(opportunity, 4));
    }
    const elsewhere = { ...bet('other', 2), spaceId: 'space-other' };
    await opportunities.create(elsewhere);
    await outcomes.create(outcomeOf(elsewhere, 20));
  });

  it("loads a space's outcomes with their opportunities and calibrates them", async () => {
    const loaded = await loadSpaceCalibration(outcomes, opportunities, 'space-acme');
    expect(loaded.calibration.timed).toBe(5);
    expect(loaded.calibration.hoursRatio).toBe(2);
    expect(loaded.calibration.bySource[OpportunitySource.Discovery].judged).toBe(2);
    expect(loaded.estimate.applied).toBe(true);
    expect(loaded.estimate.hoursFactor).toBe(2);
    expect(loaded.pairs).toHaveLength(5);
  });

  it('gives the same numbers from already-loaded pairs', async () => {
    const loaded = await loadSpaceCalibration(outcomes, opportunities, 'space-acme');
    expect(calibrationOf(loaded.pairs)).toEqual({
      calibration: loaded.calibration,
      estimate: loaded.estimate,
    });
  });

  it('applies only with the outcomes flag on and the space switch not off', () => {
    const on = { featureFlags: { outcomes: true } } as unknown as Settings;
    const off = { featureFlags: { outcomes: false } } as unknown as Settings;
    expect(calibrationApplies(on, {})).toBe(true);
    expect(calibrationApplies(on, { calibrateEstimates: true })).toBe(true);
    expect(calibrationApplies(on, { calibrateEstimates: false })).toBe(false);
    expect(calibrationApplies(off, {})).toBe(false);
    expect(calibrationApplies(null, {})).toBe(false);
  });
});
