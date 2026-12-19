import type { Meta, StoryObj } from '@storybook/react';
import { OpportunityRow } from './opportunity-row';
import {
  BUILDING,
  CALIBRATED,
  CHECKOUT,
  CHECKOUT_CALIBRATED,
  DISCOVERED,
  EXPORT,
  IDEA,
  OPTIONS,
  runInStory,
} from './opportunities-fixtures';

const meta: Meta<typeof OpportunityRow> = {
  title: 'Features/Opportunities/OpportunityRow',
  component: OpportunityRow,
  parameters: { layout: 'padded' },
  tags: ['autodocs'],
  decorators: [
    (Story) => (
      <ul>
        <Story />
      </ul>
    ),
  ],
  args: { projects: OPTIONS.projects, run: runInStory },
};

export default meta;
type Story = StoryObj<typeof meta>;

export const AcceptedInLine: Story = { args: { scored: CHECKOUT, inLine: true } };

/** Accepted but too big for what is left of the week. */
export const Waiting: Story = { args: { scored: EXPORT, inLine: false } };

export const Proposed: Story = { args: { scored: IDEA, inLine: false } };

/** Already a work item: no decisions left. */
export const Building: Story = { args: { scored: BUILDING, inLine: true } };

/** Proposed by the discovery agent, with its outline as the brief. */
export const Discovered: Story = { args: { scored: DISCOVERED, inLine: false } };

/** Spec 153: stored → calibrated estimate, with where the calibration came from. */
export const Calibrated: Story = {
  args: { scored: CHECKOUT_CALIBRATED, inLine: true, calibration: CALIBRATED },
};
