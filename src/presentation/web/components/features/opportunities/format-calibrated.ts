/**
 * "stored → calibrated" for an estimate the board calibrated from outcomes
 * (spec 153), or just the stored value when calibration left it alone. Shared
 * by the opportunity row and the capacity bar so both read the same way.
 */

const DECIMALS = 10;

function round(value: number): number {
  return Math.round(value * DECIMALS) / DECIMALS;
}

export function formatCalibrated(stored: number, calibrated: number): string {
  const shown = round(calibrated);
  return shown === round(stored) ? String(round(stored)) : `${round(stored)} → ${shown}`;
}
