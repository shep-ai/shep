/**
 * The calibrated stories pair outcome numbers with the calibration the board
 * applies. They must agree, or the screens show a factor the outcomes could
 * not have produced (spec 153).
 */
import { describe, it, expect } from 'vitest';
import { estimateCalibration } from '@shepai/core/domain/shared/estimate-calibration';
import { CALIBRATED } from '@/components/features/opportunities/opportunities-fixtures';
import { CALIBRATING_OUTCOMES } from '@/components/features/opportunities/outcomes-fixtures';

describe('calibration fixtures (spec 153)', () => {
  it('derive the board calibration from the outcomes the stories show', () => {
    expect(estimateCalibration(CALIBRATING_OUTCOMES)).toEqual(CALIBRATED);
  });
});
