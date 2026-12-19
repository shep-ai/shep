import { describe, it, expect } from 'vitest';
import {
  DEFAULT_OPPORTUNITY_WEIGHTS,
  MAX_REVIEW_HOURS,
  MIN_REVIEW_HOURS,
  drawLine,
  evidenceOf,
  rankOpportunities,
  scoreOpportunity,
} from '@/domain/shared/opportunity-score.js';
import { NO_CALIBRATION, type EstimateCalibration } from '@/domain/shared/estimate-calibration.js';
import {
  OpportunitySource,
  OpportunityStatus,
  SignalKind,
  type Opportunity,
  type Signal,
} from '@/domain/generated/output.js';

const T = new Date('2026-10-05T10:00:00Z');
const WEIGHTS = { reach: 1, revenue: 2, urgency: 3, strategic: 5, weeklyReviewHours: 10 };

function signal(extra: Partial<Signal> = {}): Signal {
  return {
    id: `sig-${Math.random()}`,
    spaceId: 's',
    kind: SignalKind.Feedback,
    title: 'Checkout is slow',
    urgent: false,
    createdAt: T,
    updatedAt: T,
    ...extra,
  };
}

function opportunity(id: string, extra: Partial<Opportunity> = {}): Opportunity {
  return {
    id,
    spaceId: 's',
    title: id,
    status: OpportunityStatus.Accepted,
    reviewHours: 4,
    confidence: 1,
    strategic: false,
    createdAt: T,
    updatedAt: T,
    ...extra,
  };
}

describe('evidenceOf', () => {
  it('counts named customers once, with their largest revenue, and anonymous signals each', () => {
    const evidence = evidenceOf([
      signal({ customer: 'Globex', monthlyRevenue: 1000 }),
      signal({ customer: ' globex ', monthlyRevenue: 4000, urgent: true }),
      signal({ customer: 'Initech', monthlyRevenue: 500 }),
      signal(),
      signal({ customer: '  ' }),
    ]);
    expect(evidence).toEqual({ signals: 5, customers: 4, revenueAtStake: 4500, urgentSignals: 1 });
  });
});

describe('scoreOpportunity', () => {
  it('is value times confidence per review hour', () => {
    const scored = scoreOpportunity(
      opportunity('o', { reviewHours: 2, confidence: 0.5, strategic: true }),
      [signal({ customer: 'Globex', monthlyRevenue: 3000, urgent: true })],
      WEIGHTS
    );
    // 1×1 customer + 2×3 revenue units + 3×1 urgent + 5 strategic = 15
    expect(scored.value).toBe(15);
    expect(scored.score).toBe(3.75);
  });

  it('never divides by less than the minimum review estimate', () => {
    const scored = scoreOpportunity(opportunity('o', { reviewHours: 0 }), [signal()], WEIGHTS);
    expect(scored.score).toBe(1 / MIN_REVIEW_HOURS);
  });

  it('has sensible defaults', () => {
    expect(DEFAULT_OPPORTUNITY_WEIGHTS.weeklyReviewHours).toBeGreaterThan(0);
  });
});

describe('rankOpportunities', () => {
  it('ranks by score, then cheaper review, then age', () => {
    const later = new Date(T.getTime() + 1000);
    const ranked = rankOpportunities([
      scoreOpportunity(opportunity('low', { reviewHours: 8 }), [signal()], WEIGHTS),
      scoreOpportunity(opportunity('young', { createdAt: later }), [signal()], WEIGHTS),
      scoreOpportunity(opportunity('old'), [signal()], WEIGHTS),
      scoreOpportunity(opportunity('high', { reviewHours: 1 }), [signal()], WEIGHTS),
    ]);
    expect(ranked.map((s) => s.opportunity.id)).toEqual(['high', 'old', 'young', 'low']);
  });
});

describe('drawLine', () => {
  it('keeps building work first, then fits accepted bets best-first', () => {
    const line = drawLine(
      [
        scoreOpportunity(
          opportunity('building', { status: OpportunityStatus.Building, reviewHours: 3 }),
          [],
          WEIGHTS
        ),
        scoreOpportunity(
          opportunity('best', { reviewHours: 4 }),
          [signal(), signal(), signal()],
          WEIGHTS
        ),
        scoreOpportunity(opportunity('too-big', { reviewHours: 6 }), [signal(), signal()], WEIGHTS),
        scoreOpportunity(opportunity('small', { reviewHours: 2 }), [signal()], WEIGHTS),
        scoreOpportunity(
          opportunity('proposed', { status: OpportunityStatus.Proposed }),
          [signal()],
          WEIGHTS
        ),
      ],
      10
    );
    expect(line.inLine.map((s) => s.opportunity.id)).toEqual(['building', 'best', 'small']);
    expect(line.waiting.map((s) => s.opportunity.id)).toEqual(['too-big']);
    expect(line.usedHours).toBe(9);
    expect(line.capacityHours).toBe(10);
  });
});

describe('calibrated scoring (spec 153)', () => {
  function calibration(over: Partial<EstimateCalibration> = {}): EstimateCalibration {
    return {
      ...NO_CALIBRATION,
      confidenceFactorBySource: { ...NO_CALIBRATION.confidenceFactorBySource },
      applied: true,
      ...over,
    };
  }

  function board(cal?: EstimateCalibration) {
    const scored = [
      scoreOpportunity(
        opportunity('building', { status: OpportunityStatus.Building, reviewHours: 3 }),
        [],
        WEIGHTS,
        cal
      ),
      scoreOpportunity(
        opportunity('best', { reviewHours: 4 }),
        [signal(), signal(), signal()],
        WEIGHTS,
        cal
      ),
      scoreOpportunity(
        opportunity('too-big', { reviewHours: 6 }),
        [signal(), signal()],
        WEIGHTS,
        cal
      ),
      scoreOpportunity(opportunity('small', { reviewHours: 2 }), [signal()], WEIGHTS, cal),
    ];
    return { scored, line: drawLine(scored, 10) };
  }

  it('changes nothing without calibration or with NO_CALIBRATION', () => {
    const plain = board();
    const neutral = board(NO_CALIBRATION);
    expect(neutral.scored.map((s) => s.score)).toEqual(plain.scored.map((s) => s.score));
    expect(neutral.line.inLine.map((s) => s.opportunity.id)).toEqual(
      plain.line.inLine.map((s) => s.opportunity.id)
    );
    expect(neutral.line.usedHours).toBe(plain.line.usedHours);
    expect(plain.line.rawUsedHours).toBe(plain.line.usedHours);
    expect(plain.scored[1]?.estimate).toEqual({
      reviewHours: 4,
      confidence: 1,
      calibratedReviewHours: 4,
      calibratedConfidence: 1,
    });
  });

  it('fills the line until calibrated hours reach capacity', () => {
    const { line } = board(calibration({ hoursFactor: 2 }));
    // building 3h → 6h; best 4h → 8h no longer fits beside it; small 2h → 4h does.
    expect(line.inLine.map((s) => s.opportunity.id)).toEqual(['building', 'small']);
    expect(line.waiting.map((s) => s.opportunity.id)).toEqual(['best', 'too-big']);
    expect(line.usedHours).toBe(10);
    expect(line.rawUsedHours).toBe(5);
  });

  it('caps calibrated hours at the largest estimate and confidence at 1', () => {
    const scored = scoreOpportunity(
      opportunity('huge', { reviewHours: 150, confidence: 0.9 }),
      [signal()],
      WEIGHTS,
      calibration({
        hoursFactor: 3,
        confidenceFactorBySource: { ...NO_CALIBRATION.confidenceFactorBySource, Manual: 1.5 },
      })
    );
    expect(scored.estimate.calibratedReviewHours).toBe(MAX_REVIEW_HOURS);
    expect(scored.estimate.calibratedConfidence).toBe(1);
  });

  it('ranks a Discovery bet below an equal Manual one when Discovery solves less', () => {
    const cal = calibration({
      confidenceFactorBySource: {
        ...NO_CALIBRATION.confidenceFactorBySource,
        [OpportunitySource.Discovery]: 0.6,
      },
    });
    const ranked = rankOpportunities([
      scoreOpportunity(
        opportunity('found', { source: OpportunitySource.Discovery, confidence: 0.8 }),
        [signal()],
        WEIGHTS,
        cal
      ),
      scoreOpportunity(opportunity('shaped', { confidence: 0.8 }), [signal()], WEIGHTS, cal),
    ]);
    expect(ranked.map((s) => s.opportunity.id)).toEqual(['shaped', 'found']);
  });
});
