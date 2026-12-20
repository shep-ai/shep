/**
 * Estimate calibration (spec 153): how far a space's outcomes say its review
 * estimates and confidence should move before they score and draw the line.
 *
 *   hoursFactor       = actual ÷ estimated review hours over timed outcomes
 *   confidenceFactor  = a source's solved rate ÷ the space's solved rate
 *
 * Each factor stays at 1 until it has MIN_CALIBRATION_SAMPLE outcomes behind
 * it, and is clamped to its bounds, so a few outliers cannot swing the board.
 * A space whose judged outcomes all come from one source gets no confidence
 * factor: dividing a rate by itself would only ever give 1.
 *
 * Pure: no I/O. Per the domain/ convention, relative imports carry no
 * extension.
 */

import { OpportunitySource } from '../generated/output';
import type { OutcomeCalibration } from './outcomes';

/** Outcomes behind a factor before it applies. */
export const MIN_CALIBRATION_SAMPLE = 5;

/** Bounds of the review-hours factor. */
export const HOURS_FACTOR_MIN = 0.5;
export const HOURS_FACTOR_MAX = 3;

/** Bounds of each source's confidence factor. */
export const CONFIDENCE_FACTOR_MIN = 0.5;
export const CONFIDENCE_FACTOR_MAX = 1.5;

const NEUTRAL = 1;

export interface EstimateCalibration {
  /** Whether any factor differs from 1. */
  applied: boolean;
  /** Multiplies stored review hours. */
  hoursFactor: number;
  /** Multiplies stored confidence, per opportunity source. */
  confidenceFactorBySource: Record<OpportunitySource, number>;
  /** Outcomes with actual review hours. */
  timed: number;
  /** Outcomes judged Solved or Persisting. */
  judged: number;
  /** Timed outcomes still needed before the hours factor applies. */
  needed: number;
}

function neutralBySource(): Record<OpportunitySource, number> {
  return {
    [OpportunitySource.Manual]: NEUTRAL,
    [OpportunitySource.Theme]: NEUTRAL,
    [OpportunitySource.Discovery]: NEUTRAL,
  };
}

/** No calibration: every factor 1. */
export const NO_CALIBRATION: EstimateCalibration = Object.freeze({
  applied: false,
  hoursFactor: NEUTRAL,
  confidenceFactorBySource: Object.freeze(neutralBySource()) as Record<OpportunitySource, number>,
  timed: 0,
  judged: 0,
  needed: MIN_CALIBRATION_SAMPLE,
});

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function hoursFactorOf(calibration: OutcomeCalibration): number {
  if (calibration.timed < MIN_CALIBRATION_SAMPLE || calibration.hoursRatio === undefined) {
    return NEUTRAL;
  }
  return clamp(calibration.hoursRatio, HOURS_FACTOR_MIN, HOURS_FACTOR_MAX);
}

function confidenceFactorsOf(calibration: OutcomeCalibration): Record<OpportunitySource, number> {
  const factors = neutralBySource();
  const sourcesJudged = Object.values(calibration.bySource).filter((s) => s.judged > 0).length;
  if (sourcesJudged < 2 || calibration.judged === 0 || calibration.solved === 0) return factors;
  const spaceRate = calibration.solved / calibration.judged;
  for (const source of Object.values(OpportunitySource)) {
    const outcomes = calibration.bySource[source];
    if (outcomes.judged < MIN_CALIBRATION_SAMPLE) continue;
    factors[source] = clamp(
      outcomes.solved / outcomes.judged / spaceRate,
      CONFIDENCE_FACTOR_MIN,
      CONFIDENCE_FACTOR_MAX
    );
  }
  return factors;
}

export function estimateCalibration(calibration: OutcomeCalibration): EstimateCalibration {
  const hoursFactor = hoursFactorOf(calibration);
  const confidenceFactorBySource = confidenceFactorsOf(calibration);
  return {
    applied:
      hoursFactor !== NEUTRAL ||
      Object.values(confidenceFactorBySource).some((factor) => factor !== NEUTRAL),
    hoursFactor,
    confidenceFactorBySource,
    timed: calibration.timed,
    judged: calibration.judged,
    needed: Math.max(0, MIN_CALIBRATION_SAMPLE - calibration.timed),
  };
}

const DISPLAY_DECIMALS = 10;

function roundForDisplay(value: number): number {
  return Math.round(value * DISPLAY_DECIMALS) / DISPLAY_DECIMALS;
}

/**
 * "stored → calibrated", or just the stored value when calibration left it
 * alone — how every surface shows a calibrated estimate, to one decimal.
 */
export function formatCalibrated(stored: number, calibrated: number): string {
  const before = roundForDisplay(stored);
  const after = roundForDisplay(calibrated);
  return before === after ? String(before) : `${before} → ${after}`;
}
