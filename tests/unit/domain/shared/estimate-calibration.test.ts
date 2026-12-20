import { describe, it, expect } from 'vitest';
import { OpportunitySource } from '@/domain/generated/output.js';
import type { OutcomeCalibration } from '@/domain/shared/outcomes.js';
import {
  CONFIDENCE_FACTOR_MAX,
  CONFIDENCE_FACTOR_MIN,
  HOURS_FACTOR_MAX,
  HOURS_FACTOR_MIN,
  MIN_CALIBRATION_SAMPLE,
  NO_CALIBRATION,
  estimateCalibration,
} from '@/domain/shared/estimate-calibration.js';

function bySource(
  over: Partial<OutcomeCalibration['bySource']> = {}
): OutcomeCalibration['bySource'] {
  return {
    [OpportunitySource.Manual]: { judged: 0, solved: 0 },
    [OpportunitySource.Theme]: { judged: 0, solved: 0 },
    [OpportunitySource.Discovery]: { judged: 0, solved: 0 },
    ...over,
  };
}

function calibration(over: Partial<OutcomeCalibration> = {}): OutcomeCalibration {
  return { judged: 0, solved: 0, timed: 0, bySource: bySource(), ...over };
}

describe('estimateCalibration', () => {
  it('applies nothing and says how many outcomes are needed below the floor', () => {
    const result = estimateCalibration(calibration({ timed: 3, hoursRatio: 2 }));
    expect(result.applied).toBe(false);
    expect(result.hoursFactor).toBe(1);
    expect(result.needed).toBe(MIN_CALIBRATION_SAMPLE - 3);
    expect(result.timed).toBe(3);
  });

  it('applies the actual-over-estimated hours ratio at the floor', () => {
    const result = estimateCalibration(calibration({ timed: 5, hoursRatio: 1.6 }));
    expect(result.applied).toBe(true);
    expect(result.hoursFactor).toBe(1.6);
    expect(result.needed).toBe(0);
  });

  it('clamps the hours factor to its bounds', () => {
    expect(estimateCalibration(calibration({ timed: 9, hoursRatio: 7 })).hoursFactor).toBe(
      HOURS_FACTOR_MAX
    );
    expect(estimateCalibration(calibration({ timed: 9, hoursRatio: 0.1 })).hoursFactor).toBe(
      HOURS_FACTOR_MIN
    );
  });

  it('scales confidence by each source solved rate against the space', () => {
    // Space: 6 solved of 10 (0.6). Discovery: 2 of 5 (0.4 → 0.667). Manual: 4 of 5 (0.8 → 1.333).
    const result = estimateCalibration(
      calibration({
        judged: 10,
        solved: 6,
        bySource: bySource({
          [OpportunitySource.Manual]: { judged: 5, solved: 4 },
          [OpportunitySource.Discovery]: { judged: 5, solved: 2 },
        }),
      })
    );
    expect(result.applied).toBe(true);
    expect(result.confidenceFactorBySource[OpportunitySource.Discovery]).toBeCloseTo(2 / 3, 5);
    expect(result.confidenceFactorBySource[OpportunitySource.Manual]).toBeCloseTo(4 / 3, 5);
    expect(result.confidenceFactorBySource[OpportunitySource.Theme]).toBe(1);
    expect(result.hoursFactor).toBe(1);
  });

  it('leaves a source below the floor, or a single-source space, at 1', () => {
    const singleSource = estimateCalibration(
      calibration({
        judged: 8,
        solved: 2,
        bySource: bySource({ [OpportunitySource.Manual]: { judged: 8, solved: 2 } }),
      })
    );
    expect(singleSource.applied).toBe(false);
    expect(singleSource.confidenceFactorBySource[OpportunitySource.Manual]).toBe(1);

    const thin = estimateCalibration(
      calibration({
        judged: 9,
        solved: 5,
        bySource: bySource({
          [OpportunitySource.Manual]: { judged: 5, solved: 4 },
          [OpportunitySource.Discovery]: { judged: 4, solved: 1 },
        }),
      })
    );
    expect(thin.confidenceFactorBySource[OpportunitySource.Discovery]).toBe(1);
  });

  it('clamps confidence factors and survives a space that solved nothing', () => {
    const clamped = estimateCalibration(
      calibration({
        judged: 20,
        solved: 2,
        bySource: bySource({
          [OpportunitySource.Manual]: { judged: 10, solved: 2 },
          [OpportunitySource.Discovery]: { judged: 10, solved: 0 },
        }),
      })
    );
    expect(clamped.confidenceFactorBySource[OpportunitySource.Manual]).toBe(CONFIDENCE_FACTOR_MAX);
    expect(clamped.confidenceFactorBySource[OpportunitySource.Discovery]).toBe(
      CONFIDENCE_FACTOR_MIN
    );

    const none = estimateCalibration(
      calibration({
        judged: 10,
        solved: 0,
        bySource: bySource({
          [OpportunitySource.Manual]: { judged: 5, solved: 0 },
          [OpportunitySource.Discovery]: { judged: 5, solved: 0 },
        }),
      })
    );
    expect(none.applied).toBe(false);
  });

  it('exposes a neutral NO_CALIBRATION', () => {
    expect(NO_CALIBRATION.applied).toBe(false);
    expect(NO_CALIBRATION.hoursFactor).toBe(1);
    expect(Object.values(NO_CALIBRATION.confidenceFactorBySource)).toEqual([1, 1, 1]);
  });
});
