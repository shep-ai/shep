import 'reflect-metadata';
import { describe, it, expect, beforeEach } from 'vitest';
import { GetOpportunityBoardUseCase } from '@/application/use-cases/opportunities/get-opportunity-board.use-case.js';
import { ManageOpportunityWeightsUseCase } from '@/application/use-cases/opportunities/manage-opportunity-weights.use-case.js';
import { DEFAULT_OPPORTUNITY_WEIGHTS } from '@/domain/shared/opportunity-score.js';
import { NO_CALIBRATION } from '@/domain/shared/estimate-calibration.js';
import {
  OpportunityStatus,
  OutcomeVerdict,
  SignalKind,
  type Opportunity,
  type Settings,
  type Signal,
} from '@/domain/generated/output.js';
import { ACME, opportunityWorld } from './opportunity.fixtures.js';
import { InMemoryOutcomes } from '../../../../helpers/outcome-repositories.mock.js';
import {
  createMockSettingsRepository,
  type MockSettingsRepository,
} from '../../../../helpers/settings-repository.mock.js';

const T = new Date('2026-10-05T10:00:00Z');

function bet(id: string, status: OpportunityStatus, reviewHours: number): Opportunity {
  return {
    id,
    spaceId: ACME.id,
    title: id,
    status,
    reviewHours,
    confidence: 1,
    strategic: false,
    createdAt: T,
    updatedAt: T,
  };
}

function signal(id: string, opportunityId?: string, spaceId = ACME.id): Signal {
  return {
    id,
    spaceId,
    kind: SignalKind.Feedback,
    title: id,
    urgent: false,
    ...(opportunityId ? { opportunityId } : {}),
    createdAt: T,
    updatedAt: T,
  };
}

describe('GetOpportunityBoardUseCase and weights', () => {
  let world: ReturnType<typeof opportunityWorld>;
  let board: GetOpportunityBoardUseCase;
  let weights: ManageOpportunityWeightsUseCase;
  let outcomes: InMemoryOutcomes;
  let settings: MockSettingsRepository;

  beforeEach(async () => {
    world = opportunityWorld();
    outcomes = new InMemoryOutcomes();
    settings = createMockSettingsRepository();
    board = new GetOpportunityBoardUseCase(
      world.opportunities,
      world.signals,
      world.weights,
      world.spaces,
      world.productLines,
      outcomes,
      settings
    );
    weights = new ManageOpportunityWeightsUseCase(world.weights, world.spaces, world.productLines);
    for (const o of [
      bet('building', OpportunityStatus.Building, 3),
      bet('best', OpportunityStatus.Accepted, 2),
      bet('big', OpportunityStatus.Accepted, 8),
      bet('idea', OpportunityStatus.Proposed, 1),
      bet('dropped', OpportunityStatus.Dropped, 1),
    ]) {
      await world.opportunities.create(o);
    }
    for (const s of [
      signal('a', 'best'),
      signal('b', 'best'),
      signal('c', 'big'),
      signal('loose'),
      signal('elsewhere', undefined, 'other-space'),
    ]) {
      await world.signals.create(s);
    }
  });

  it('ranks open opportunities, draws the line and lists loose signals of the space', async () => {
    await weights.set('acme', { weeklyReviewHours: 6 });
    const result = await board.execute('acme');
    if (!result.ok) throw new Error(result.error);
    const { ranked, line, unlinkedSignals, decided } = result.board;
    expect(ranked.map((s) => s.opportunity.id)).toEqual(['best', 'big', 'idea', 'building']);
    expect(line.inLine.map((s) => s.opportunity.id)).toEqual(['building', 'best']);
    expect(line.waiting.map((s) => s.opportunity.id)).toEqual(['big']);
    expect(unlinkedSignals.map((s) => s.id)).toEqual(['loose']);
    expect(decided.map((o) => o.id)).toEqual(['dropped']);
  });

  it('uses default weights until a space sets its own', async () => {
    const before = await weights.get('acme');
    expect(before.ok && before.isDefault).toBe(true);
    expect(before.ok && before.weights.weeklyReviewHours).toBe(
      DEFAULT_OPPORTUNITY_WEIGHTS.weeklyReviewHours
    );
    const set = await weights.set('acme', { reach: 4 });
    expect(set.ok && set.weights.reach).toBe(4);
    const after = await weights.get('acme');
    expect(after.ok && after.isDefault).toBe(false);
  });

  it('refuses negative weights, no capacity and unknown spaces', async () => {
    expect((await weights.set('acme', { urgency: -1 })).ok).toBe(false);
    expect((await weights.set('acme', { weeklyReviewHours: 0 })).ok).toBe(false);
    expect((await weights.set('nope', { reach: 1 })).ok).toBe(false);
    expect((await board.execute('nope')).ok).toBe(false);
  });

  describe('calibration (spec 153)', () => {
    /** Five shipped bets that each took twice their estimate. */
    async function shipFiveSlowBets(): Promise<void> {
      for (let i = 0; i < 5; i += 1) {
        const shipped = { ...bet(`shipped-${i}`, OpportunityStatus.Shipped, 1) };
        await world.opportunities.create(shipped);
        await outcomes.create({
          id: `out-${i}`,
          opportunityId: shipped.id,
          spaceId: ACME.id,
          shippedAt: T,
          reviewAt: T,
          verdict: OutcomeVerdict.Solved,
          actualReviewHours: 2,
          createdAt: T,
          updatedAt: T,
        });
      }
    }

    function flags(outcomesOn: boolean): Settings {
      return { featureFlags: { outcomes: outcomesOn } } as unknown as Settings;
    }

    it('draws the line with calibrated hours when the outcomes flag is on', async () => {
      await shipFiveSlowBets();
      settings.load.mockResolvedValue(flags(true));
      await weights.set('acme', { weeklyReviewHours: 10 });
      const result = await board.execute('acme');
      if (!result.ok) throw new Error(result.error);
      expect(result.board.calibration.applied).toBe(true);
      expect(result.board.calibration.hoursFactor).toBe(2);
      // building 3h → 6h, best 2h → 4h: 10h used; big 8h → 16h waits.
      expect(result.board.line.inLine.map((s) => s.opportunity.id)).toEqual(['building', 'best']);
      expect(result.board.line.usedHours).toBe(10);
      expect(result.board.line.rawUsedHours).toBe(5);
      expect((await world.opportunities.findById('best'))?.reviewHours).toBe(2);
    });

    it('stays uncalibrated with the flag off or the space switch off', async () => {
      await shipFiveSlowBets();
      settings.load.mockResolvedValue(flags(false));
      const flagOff = await board.execute('acme');
      if (!flagOff.ok) throw new Error(flagOff.error);
      expect(flagOff.board.calibration).toEqual(NO_CALIBRATION);

      settings.load.mockResolvedValue(flags(true));
      await weights.set('acme', { calibrateEstimates: false });
      const switchOff = await board.execute('acme');
      if (!switchOff.ok) throw new Error(switchOff.error);
      expect(switchOff.board.calibration).toEqual(NO_CALIBRATION);
      expect(switchOff.board.weights.calibrateEstimates).toBe(false);
    });
  });
});
