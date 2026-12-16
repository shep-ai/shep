import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OpportunityRow } from '@/components/features/opportunities/opportunity-row';
import { CapacityBar } from '@/components/features/opportunities/capacity-bar';
import { OutcomesPanel } from '@/components/features/opportunities/outcomes-panel';
import { OpportunityWeightsForm } from '@/components/features/opportunities/opportunity-weights-form';
import { formatCalibrated } from '@/components/features/opportunities/format-calibrated';
import {
  BOARD,
  CALIBRATED,
  CHECKOUT,
  CHECKOUT_CALIBRATED,
} from '@/components/features/opportunities/opportunities-fixtures';
import { CALIBRATION } from '@/components/features/opportunities/outcomes-fixtures';
import { NO_CALIBRATION } from '@shepai/core/domain/shared/estimate-calibration';

const actions = vi.hoisted(() => ({ setOpportunityWeights: vi.fn() }));
vi.mock('@/app/actions/manage-opportunities', () => ({
  setOpportunityWeights: (...a: unknown[]) => actions.setOpportunityWeights(...a),
}));
vi.mock('@/app/actions/outcomes', () => ({}));

const run = vi.fn(async (action: () => Promise<{ ok: boolean }>) => (await action()).ok);

describe('calibrated estimates on the web (spec 153)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actions.setOpportunityWeights.mockResolvedValue({ ok: true });
  });

  it('formats a stored estimate, and stored → calibrated when they differ', () => {
    expect(formatCalibrated(6, 6)).toBe('6');
    expect(formatCalibrated(6, 9.6)).toBe('6 → 9.6');
  });

  it('shows the stored estimate only when nothing is calibrated', () => {
    render(<OpportunityRow scored={CHECKOUT} inLine projects={[]} run={run} />);
    const row = screen.getByTestId(`opportunity-${CHECKOUT.opportunity.id}`);
    expect(row).toHaveTextContent('6 h · 70% confidence');
    expect(screen.queryByTestId(`opportunity-calibrated-${CHECKOUT.opportunity.id}`)).toBeNull();
  });

  it('shows stored and calibrated estimates with where the calibration came from', () => {
    render(
      <OpportunityRow
        scored={CHECKOUT_CALIBRATED}
        calibration={CALIBRATED}
        inLine
        projects={[]}
        run={run}
      />
    );
    const cost = screen.getByTestId(`opportunity-calibrated-${CHECKOUT.opportunity.id}`);
    expect(cost).toHaveTextContent('6 → 9.6 h · 70 → 56% confidence');
    expect(cost.getAttribute('title')).toContain('5 shipped outcomes');
  });

  it('shows calibrated capacity with the stored hours in its tooltip', () => {
    render(<CapacityBar usedHours={21} rawUsedHours={14} capacityHours={24} waiting={0} />);
    const used = screen.getByTestId('capacity-used');
    expect(used).toHaveTextContent('21 of 24 review hours');
    expect(used.getAttribute('title')).toContain('14');
  });

  it('says whether the board is calibrated, how much it still needs, or that it is off', () => {
    const { rerender } = render(
      <OutcomesPanel outcomes={[]} calibration={CALIBRATION} estimate={CALIBRATED} run={run} />
    );
    expect(screen.getByTestId('outcomes-estimate')).toHaveTextContent('×1.6');

    rerender(
      <OutcomesPanel
        outcomes={[]}
        calibration={CALIBRATION}
        estimate={{ ...NO_CALIBRATION, timed: 2, needed: 3 }}
        run={run}
      />
    );
    expect(screen.getByTestId('outcomes-estimate')).toHaveTextContent('2 of 5');

    rerender(
      <OutcomesPanel
        outcomes={[]}
        calibration={CALIBRATION}
        estimate={NO_CALIBRATION}
        calibrationOff
        run={run}
      />
    );
    expect(screen.getByTestId('outcomes-estimate')).toHaveTextContent('off');
  });

  it('turns calibration off for the space from the weights form', async () => {
    render(<OpportunityWeightsForm weights={BOARD.weights} run={run} />);
    const toggle = screen.getByTestId('weights-calibrate');
    expect(toggle).toHaveAttribute('data-state', 'checked');
    await userEvent.click(toggle);
    await userEvent.click(screen.getByTestId('weights-submit'));
    expect(actions.setOpportunityWeights).toHaveBeenCalledWith(
      BOARD.weights.spaceId,
      expect.objectContaining({ calibrateEstimates: false, weeklyReviewHours: 16 })
    );
  });
});
