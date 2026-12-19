import type { Meta, StoryObj } from '@storybook/react';
import { fn } from '@storybook/test';
import { FleetControllerHolds } from './fleet-controller-holds';
import { AUTONOMOUS_WITH_HOLDS } from './fleet-controller-fixtures';

const meta: Meta<typeof FleetControllerHolds> = {
  title: 'Fleet/FleetControllerHolds',
  component: FleetControllerHolds,
  args: { onAction: fn(), actions: AUTONOMOUS_WITH_HOLDS.actions },
};
export default meta;

type Story = StoryObj<typeof FleetControllerHolds>;

export const Default: Story = { args: { holds: AUTONOMOUS_WITH_HOLDS.holds } };
export const Lifting: Story = {
  args: { holds: AUTONOMOUS_WITH_HOLDS.holds, pending: 'lift_hold:hold-1' },
};
export const Empty: Story = { args: { holds: [] } };
