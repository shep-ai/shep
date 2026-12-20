import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerPanel } from './fleet-controller-panel';
import { ADVISORY_WITH_PROPOSALS, AUTONOMOUS_WITH_HOLDS } from './fleet-controller-fixtures';

const meta: Meta<typeof FleetControllerPanel> = {
  title: 'Fleet/FleetControllerPanel',
  component: FleetControllerPanel,
  args: { onAction: fn() },
  decorators: [(Story) => <div className="max-w-md">{Story()}</div>],
};
export default meta;

type Story = StoryObj<typeof FleetControllerPanel>;

export const Default: Story = {
  args: {
    snapshot: {
      ...ADVISORY_WITH_PROPOSALS,
      proposals: [],
      recent: [],
      actions: ADVISORY_WITH_PROPOSALS.actions.slice(0, 1),
    },
  },
};
export const AdvisoryWithProposals: Story = { args: { snapshot: ADVISORY_WITH_PROPOSALS } };
export const AutonomousWithHolds: Story = { args: { snapshot: AUTONOMOUS_WITH_HOLDS } };
export const ActionInFlight: Story = {
  args: { snapshot: AUTONOMOUS_WITH_HOLDS, pending: 'lift_hold:hold-1' },
};
export const Loading: Story = { args: { loading: true } };
export const Error: Story = { args: { error: 'database is locked' } };
/** With the fleetController flag off there is no snapshot, and nothing renders. */
export const FlagOff: Story = { args: { snapshot: undefined } };
