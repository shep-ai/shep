import type { Meta, StoryObj } from '@storybook/react';
import { OutcomesPanel } from './outcomes-panel';
import { runInStory } from './opportunities-fixtures';
import { CALIBRATED } from './opportunities-fixtures';
import {
  CALIBRATING_OUTCOMES,
  CALIBRATION,
  EMPTY_CALIBRATION,
  PENDING_OUTCOME,
  SOLVED_OUTCOME,
} from './outcomes-fixtures';
import { NO_CALIBRATION } from '@shepai/core/domain/shared/estimate-calibration';

const meta: Meta<typeof OutcomesPanel> = {
  title: 'Features/Opportunities/OutcomesPanel',
  component: OutcomesPanel,
  parameters: { layout: 'padded' },
  tags: ['autodocs'],
  args: { run: runInStory },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  args: { outcomes: [PENDING_OUTCOME, SOLVED_OUTCOME], calibration: CALIBRATION },
};

export const NothingShipped: Story = {
  args: { outcomes: [], calibration: EMPTY_CALIBRATION },
};

/** Spec 153: the board calibrates its estimates from these outcomes. */
export const Calibrating: Story = {
  args: { outcomes: [SOLVED_OUTCOME], calibration: CALIBRATING_OUTCOMES, estimate: CALIBRATED },
};

/** Spec 153: too few outcomes with review hours to calibrate yet. */
export const NeedsMoreOutcomes: Story = {
  args: {
    outcomes: [SOLVED_OUTCOME],
    calibration: CALIBRATION,
    estimate: { ...NO_CALIBRATION, timed: 2, needed: 3 },
  },
};

/** Spec 153: the space switched calibration off. */
export const CalibrationOff: Story = {
  args: {
    outcomes: [SOLVED_OUTCOME],
    calibration: CALIBRATION,
    estimate: NO_CALIBRATION,
    calibrationOff: true,
  },
};
