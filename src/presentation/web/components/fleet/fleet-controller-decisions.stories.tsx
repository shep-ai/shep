import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerDecisions } from './fleet-controller-decisions';
import { ADVISORY_WITH_PROPOSALS, AUTONOMOUS_WITH_HOLDS } from './fleet-controller-fixtures';

const meta: Meta<typeof FleetControllerDecisions> = {
  title: 'Fleet/FleetControllerDecisions',
  component: FleetControllerDecisions,
  args: { title: 'Proposals', empty: 'No proposals waiting.', testId: 'story', onAction: fn() },
};
export default meta;

type Story = StoryObj<typeof FleetControllerDecisions>;

export const Proposals: Story = {
  args: { decisions: ADVISORY_WITH_PROPOSALS.proposals, actions: ADVISORY_WITH_PROPOSALS.actions },
};
export const Recent: Story = {
  args: { title: 'Recent decisions', decisions: AUTONOMOUS_WITH_HOLDS.recent },
};
export const Empty: Story = { args: { decisions: [] } };
